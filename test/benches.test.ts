import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
	deleteBenchRow,
	getBench,
	getBenchByPhotoKey,
	getBenchDetail,
	insertBench,
	listByUser,
	listPublishedInBox,
	setBenchStatus
} from '../app/.server/benches';
import { flagMissing } from '../app/.server/missing';
import { applyVisitVerdict, recordVisit, recordVisitWithPhoto } from '../app/.server/visits';
import { makeBench, makeUser } from './helpers';

async function add(userId: string, lat: number, lng: number, now = Date.UTC(2026, 10, 19)) {
	const id = crypto.randomUUID();
	await insertBench(env.DB, { id, userId, lat, lng, note: 'nice view', photoKey: crypto.randomUUID(), now });
	return id;
}

describe('bench repository', () => {
	it('inserts as pending and reads back', async () => {
		const user = await makeUser();
		const id = await add(user.id, 51.5, -0.1);
		const bench = await getBench(env.DB, id);
		expect(bench).toMatchObject({
			id,
			userId: user.id,
			lat: 51.5,
			lng: -0.1,
			note: 'nice view',
			status: 'pending',
			moderationReason: null
		});
		expect(await getBenchByPhotoKey(env.DB, bench!.photoKey)).toEqual(bench);
	});

	it('returns null for unknown ids', async () => {
		expect(await getBench(env.DB, 'missing')).toBeNull();
		expect(await getBenchByPhotoKey(env.DB, 'missing')).toBeNull();
	});

	it('lists only published benches inside the box, with public fields only', async () => {
		const user = await makeUser({ displayName: 'Ada' });
		const inside = await add(user.id, 10.5, 20.5);
		const pending = await add(user.id, 10.6, 20.6);
		const outside = await add(user.id, 40, 20.5);
		await setBenchStatus(env.DB, inside, 'published', null);
		await setBenchStatus(env.DB, outside, 'published', null);

		const found = await listPublishedInBox(env.DB, { w: 20, s: 10, e: 21, n: 11 });
		const ids = found.map((b) => b.id);
		expect(ids).toContain(inside);
		expect(ids).not.toContain(pending);
		expect(ids).not.toContain(outside);

		const row = found.find((b) => b.id === inside)!;
		expect(row).toEqual({
			id: inside,
			lat: 10.5,
			lng: 20.5,
			note: 'nice view',
			photoKey: expect.any(String),
			displayName: 'Ada',
			added: '2026-11',
			visitCount: 0,
			lastVisited: null,
			missing: false
		});
	});

	it('handles a box that crosses the antimeridian', async () => {
		const user = await makeUser();
		const east = await add(user.id, -17.5, 179.5);
		const west = await add(user.id, -17.5, -179.5);
		const far = await add(user.id, -17.5, 0);
		for (const id of [east, west, far]) await setBenchStatus(env.DB, id, 'published', null);
		const ids = (await listPublishedInBox(env.DB, { w: 179, s: -18, e: -179, n: -17 })).map((b) => b.id);
		expect(ids).toContain(east);
		expect(ids).toContain(west);
		expect(ids).not.toContain(far);
	});

	it('lists a user benches newest first and deletes rows', async () => {
		const user = await makeUser();
		const older = await add(user.id, 1, 1, 1000);
		const newer = await add(user.id, 1, 1, 2000);
		expect((await listByUser(env.DB, user.id)).map((b) => b.id)).toEqual([newer, older]);
		await deleteBenchRow(env.DB, older);
		expect(await getBench(env.DB, older)).toBeNull();
	});
});

describe('bench counts and detail', () => {
	const NOV = Date.UTC(2026, 10, 5);
	const DEC = Date.UTC(2026, 11, 3);
	const AROUND_BENCH = { w: 0.5, s: 0.5, e: 1.5, n: 1.5 };

	it('adds visit and missing counts to the map query', async () => {
		const bench = await makeBench();
		await recordVisit(env.DB, bench.id, (await makeUser()).id, NOV);
		await recordVisit(env.DB, bench.id, (await makeUser()).id, DEC);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const found = (await listPublishedInBox(env.DB, AROUND_BENCH)).find((b) => b.id === bench.id)!;
		expect(found).toMatchObject({ visitCount: 2, lastVisited: '2026-12', missing: true });
	});

	it('shows a bench publicly without user ids, exact times or unpublished photos', async () => {
		const owner = await makeUser({ displayName: 'Ada' });
		const bench = await makeBench('published', owner);
		const grace = await makeUser({ displayName: 'Grace' });
		const tom = await makeUser({ displayName: 'Tom' });
		const publishedKey = crypto.randomUUID();
		const pendingKey = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, grace.id, publishedKey, NOV);
		await applyVisitVerdict(env.DB, publishedKey, 'published', null);
		await recordVisitWithPhoto(env.DB, bench.id, tom.id, pendingKey, DEC);
		await applyVisitVerdict(env.DB, pendingKey, 'pending', 'Held for review.');

		const detail = (await getBenchDetail(env.DB, bench.id, null))!;
		expect(detail).toEqual({
			id: bench.id,
			status: 'published',
			note: 'A bench',
			displayName: 'Ada',
			added: '2026-11',
			photoKey: bench.photoKey,
			visitCount: 2,
			lastVisited: '2026-12',
			missingCount: 0,
			missing: false,
			visits: [
				{ displayName: 'Tom', month: '2026-12', photoKey: null },
				{ displayName: 'Grace', month: '2026-11', photoKey: publishedKey }
			]
		});
		const json = JSON.stringify(detail);
		for (const secret of [owner.id, grace.id, tom.id, pendingKey, 'Held for review.']) expect(json).not.toContain(secret);
		expect(json).not.toMatch(/\d{13}/);
	});

	it("never shows an admin another visitor's pending photo", async () => {
		const bench = await makeBench();
		const admin = await makeUser({ role: 'admin' });
		const tom = await makeUser({ displayName: 'Tom' });
		const pendingKey = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, tom.id, pendingKey, DEC);
		const detail = (await getBenchDetail(env.DB, bench.id, admin))!;
		expect(detail.visits).toEqual([{ displayName: 'Tom', month: '2026-12', photoKey: null }]);
		expect(JSON.stringify(detail)).not.toContain(pendingKey);
	});

	it("adds the caller's own visit and flag for a signed-in viewer", async () => {
		const bench = await makeBench();
		const tom = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, tom.id, key, DEC);
		await applyVisitVerdict(env.DB, key, 'pending', 'Held for review.');
		expect(await getBenchDetail(env.DB, bench.id, tom)).toMatchObject({
			myVisit: { month: '2026-12', photoKey: key, photoStatus: 'pending', moderationReason: 'Held for review.' },
			iFlaggedMissing: false
		});
		const flagger = await makeUser();
		await flagMissing(env.DB, bench.id, flagger.id);
		expect(await getBenchDetail(env.DB, bench.id, flagger)).toMatchObject({ myVisit: null, iFlaggedMissing: true });
		const anonymous = (await getBenchDetail(env.DB, bench.id, null))!;
		expect('myVisit' in anonymous).toBe(false);
		expect('iFlaggedMissing' in anonymous).toBe(false);
	});

	it('lists the 20 most recent visits publicly and every visit to admins', async () => {
		const bench = await makeBench();
		const oldest = await makeUser({ displayName: 'First' });
		await recordVisit(env.DB, bench.id, oldest.id, NOV);
		for (let i = 0; i < 20; i++) await recordVisit(env.DB, bench.id, (await makeUser()).id, DEC + i);
		const shown = (await getBenchDetail(env.DB, bench.id, null))!;
		expect(shown.visitCount).toBe(21);
		expect(shown.visits.length).toBe(20);
		expect(shown.visits.map((v) => v.displayName)).not.toContain('First');
		const forAdmin = (await getBenchDetail(env.DB, bench.id, await makeUser({ role: 'admin' })))!;
		expect(forAdmin.visits.length).toBe(21);
		expect(forAdmin.visits.at(-1)!.displayName).toBe('First');
	});

	it('returns a gone bench to admins only, and a pending or rejected one to nobody', async () => {
		const admin = await makeUser({ role: 'admin' });
		const gone = await makeBench('gone');
		expect(await getBenchDetail(env.DB, gone.id, null)).toBeNull();
		expect(await getBenchDetail(env.DB, gone.id, await makeUser())).toBeNull();
		expect(await getBenchDetail(env.DB, gone.id, admin)).toMatchObject({ id: gone.id, status: 'gone' });
		for (const status of ['pending', 'rejected'] as const) {
			const bench = await makeBench(status);
			expect(await getBenchDetail(env.DB, bench.id, admin)).toBeNull();
			expect(await getBenchDetail(env.DB, bench.id, bench.owner)).toBeNull();
		}
	});
});

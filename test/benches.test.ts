import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
	deleteBenchRow,
	getBench,
	getBenchByPhotoKey,
	insertBench,
	listByUser,
	listPublishedInBox,
	setBenchStatus
} from '../app/.server/benches';
import { makeUser } from './helpers';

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
			added: '2026-11'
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

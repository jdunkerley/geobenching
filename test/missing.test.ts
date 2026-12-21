import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getBench, getBenchDetail, listPublishedInBox, setBenchStatus } from '../app/.server/benches';
import { clearMissingFlags, flagMissing, listFlaggedBenches, markGone, missingRevision } from '../app/.server/missing';
import { recordVisit } from '../app/.server/visits';
import { makeBench, makeUser, missingCount } from './helpers';

const T = Date.UTC(2026, 11, 1);
const AROUND_BENCH = { w: 0.5, s: 0.5, e: 1.5, n: 1.5 };

async function flaggedTwice(at: number = T) {
	const bench = await makeBench();
	await flagMissing(env.DB, bench.id, (await makeUser()).id, at);
	await flagMissing(env.DB, bench.id, (await makeUser()).id, at);
	return bench;
}

describe('missing flags', () => {
	it('marks a bench missing once two different users flag it, counting each user once', async () => {
		const bench = await makeBench();
		const first = await makeUser();
		expect(await flagMissing(env.DB, bench.id, first.id)).toBe('flagged');
		expect(await flagMissing(env.DB, bench.id, first.id)).toBe('already_flagged');
		expect(await missingCount(bench.id)).toBe(1);
		expect((await getBenchDetail(env.DB, bench.id, null))!.missing).toBe(false);
		expect(await flagMissing(env.DB, bench.id, (await makeUser()).id)).toBe('flagged');
		expect(await getBenchDetail(env.DB, bench.id, null)).toMatchObject({ missing: true, missingCount: 2 });
	});

	it('refuses benches that are not published and suspended users', async () => {
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const bench = await makeBench(status);
			expect(await flagMissing(env.DB, bench.id, (await makeUser()).id)).toBe('not_found');
			expect(await missingCount(bench.id)).toBe(0);
		}
		const bench = await makeBench();
		expect(await flagMissing(env.DB, bench.id, (await makeUser({ banned: true })).id)).toBe('not_found');
		expect(await flagMissing(env.DB, 'no-such-bench', (await makeUser()).id)).toBe('not_found');

		// Someone who flagged a bench that has since been taken down is told it was not found.
		const flagger = await makeUser();
		await flagMissing(env.DB, bench.id, flagger.id);
		await setBenchStatus(env.DB, bench.id, 'pending', 'Reported by users.');
		expect(await flagMissing(env.DB, bench.id, flagger.id)).toBe('not_found');
	});

	it('marks a flagged bench gone only with the revision the admin saw', async () => {
		const bench = await flaggedTwice();
		const revision = await missingRevision(env.DB, bench.id);
		expect(await markGone(env.DB, bench.id, 'stale')).toBe(false);
		expect((await getBench(env.DB, bench.id))!.status).toBe('published');
		expect(await markGone(env.DB, bench.id, revision)).toBe(true);
		expect((await getBench(env.DB, bench.id))!.status).toBe('gone');
		expect(await missingCount(bench.id)).toBe(0);
		expect((await listPublishedInBox(env.DB, AROUND_BENCH)).map((b) => b.id)).not.toContain(bench.id);
		expect(await markGone(env.DB, bench.id, revision)).toBe(false);
	});

	it('keeps the flags of a bench that was already gone when the admin acted', async () => {
		const bench = await flaggedTwice();
		const revision = await missingRevision(env.DB, bench.id);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await markGone(env.DB, bench.id, revision)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);
		expect((await getBench(env.DB, bench.id))!.status).toBe('gone');
	});

	it('refuses a revision from before the flags were cleared and raised again, even with the same count and times', async () => {
		const bench = await flaggedTwice(T);
		const before = await missingRevision(env.DB, bench.id);
		await recordVisit(env.DB, bench.id, (await makeUser()).id, T);
		await flagMissing(env.DB, bench.id, (await makeUser()).id, T);
		await flagMissing(env.DB, bench.id, (await makeUser()).id, T);
		const now = await missingRevision(env.DB, bench.id);
		expect(now).not.toBe(before);

		expect(await clearMissingFlags(env.DB, bench.id, before)).toBe(false);
		expect(await markGone(env.DB, bench.id, before)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);

		expect(await clearMissingFlags(env.DB, bench.id, now)).toBe(true);
		expect(await missingCount(bench.id)).toBe(0);
		expect((await getBench(env.DB, bench.id))!.status).toBe('published');
	});

	it('does nothing below the threshold or for a bench that is no longer published', async () => {
		const bench = await makeBench();
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const single = await missingRevision(env.DB, bench.id);
		expect(await clearMissingFlags(env.DB, bench.id, single)).toBe(false);
		expect(await markGone(env.DB, bench.id, single)).toBe(false);
		expect(await missingCount(bench.id)).toBe(1);

		const takenDown = await flaggedTwice();
		const revision = await missingRevision(env.DB, takenDown.id);
		await setBenchStatus(env.DB, takenDown.id, 'pending', 'Reported by users.');
		expect(await clearMissingFlags(env.DB, takenDown.id, revision)).toBe(false);
		expect(await markGone(env.DB, takenDown.id, revision)).toBe(false);
	});

	it('lists flagged benches with their evidence and revision', async () => {
		const bench = await makeBench();
		await recordVisit(env.DB, bench.id, (await makeUser()).id, Date.UTC(2026, 9, 10));
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const once = await makeBench();
		await flagMissing(env.DB, once.id, (await makeUser()).id);

		const listed = await listFlaggedBenches(env.DB);
		expect(listed.find((item) => item.benchId === bench.id)).toEqual({
			benchId: bench.id,
			revision: await missingRevision(env.DB, bench.id),
			photoKey: bench.photoKey,
			note: 'A bench',
			reportCount: 2,
			lastVisited: '2026-10'
		});
		expect(listed.map((item) => item.benchId)).not.toContain(once.id);
		expect(await missingRevision(env.DB, 'no-such-bench')).toBe('');
	});
});

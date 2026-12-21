import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { setBenchStatus } from '../app/.server/benches';
import { flagMissing } from '../app/.server/missing';
import {
	applyVisitVerdict,
	deleteVisit,
	getVisitByPhotoKey,
	listHeldVisitPhotos,
	listPublishedVisitPhotosOfQueuedBenches,
	listVisitsByUser,
	markVisitPhotoPublished,
	markVisitPhotoRejected,
	recordVisit,
	recordVisitWithPhoto,
	type VisitWrite
} from '../app/.server/visits';
import { makeBench, makeUser, missingCount, visitRow } from './helpers';

const NOV = Date.UTC(2026, 10, 5);
const DEC = Date.UTC(2026, 11, 3);

async function flagTwice(benchId: string) {
	await flagMissing(env.DB, benchId, (await makeUser()).id);
	await flagMissing(env.DB, benchId, (await makeUser()).id);
}

describe('visit repository', () => {
	it('records a visit and moves its date on a revisit without a photo, keeping the photo', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV)).toEqual({ committed: true, previousPhotoKey: null });
		expect(await recordVisit(env.DB, bench.id, visitor.id, DEC)).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toEqual({
			visited_at: DEC,
			photo_key: key,
			photo_status: 'pending',
			moderation_reason: null
		});
	});

	it('replaces the photo on a revisit with one, resets its state and names the key it displaced', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const first = crypto.randomUUID();
		const second = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, first, NOV);
		await applyVisitVerdict(env.DB, first, 'pending', 'Held.');
		expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, second, DEC)).toEqual({ committed: true, previousPhotoKey: first });
		expect(await visitRow(bench.id, visitor.id)).toEqual({
			visited_at: DEC,
			photo_key: second,
			photo_status: 'pending',
			moderation_reason: null
		});
	});

	it('writes nothing for a bench that is not published or a user who is suspended or deleted', async () => {
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const bench = await makeBench(status);
			const visitor = await makeUser();
			expect(await recordVisit(env.DB, bench.id, visitor.id, NOV)).toBe(false);
			expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, crypto.randomUUID(), NOV)).toEqual({
				committed: false,
				previousPhotoKey: null
			});
			expect(await visitRow(bench.id, visitor.id)).toBeNull();
		}
		const bench = await makeBench();
		const suspended = await makeUser({ banned: true });
		expect(await recordVisit(env.DB, bench.id, suspended.id, NOV)).toBe(false);
		const deleted = await makeUser();
		await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(deleted.id).run();
		expect(await recordVisit(env.DB, bench.id, deleted.id, NOV)).toBe(false);
		expect(await recordVisit(env.DB, 'no-such-bench', (await makeUser()).id, NOV)).toBe(false);
	});

	it('does not move the date of an existing visit once the bench has gone', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await recordVisit(env.DB, bench.id, visitor.id, NOV);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await recordVisit(env.DB, bench.id, visitor.id, DEC)).toBe(false);
		expect((await visitRow(bench.id, visitor.id))!.visited_at).toBe(NOV);
	});

	it('clears missing reports when a visit is saved, with or without a photo, and not when it is refused', async () => {
		const bench = await makeBench();
		await flagTwice(bench.id);
		expect(await recordVisit(env.DB, bench.id, (await makeUser({ banned: true })).id, NOV)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);
		expect(await recordVisit(env.DB, bench.id, (await makeUser()).id, NOV)).toBe(true);
		expect(await missingCount(bench.id)).toBe(0);

		await flagTwice(bench.id);
		expect((await recordVisitWithPhoto(env.DB, bench.id, (await makeUser()).id, crypto.randomUUID(), NOV)).committed).toBe(true);
		expect(await missingCount(bench.id)).toBe(0);

		// A visit refused because the bench is no longer published leaves its flags alone.
		const takenDown = await makeBench();
		await flagTwice(takenDown.id);
		await setBenchStatus(env.DB, takenDown.id, 'pending', 'Reported by users.');
		expect(await recordVisit(env.DB, takenDown.id, (await makeUser()).id, NOV)).toBe(false);
		expect(await missingCount(takenDown.id)).toBe(2);
	});

	it('applies an automated verdict only to the same upload while nobody has decided it', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await applyVisitVerdict(env.DB, crypto.randomUUID(), 'published', null)).toBe(false);
		expect(await applyVisitVerdict(env.DB, key, 'pending', 'Held.')).toBe(true);
		expect(await applyVisitVerdict(env.DB, key, 'published', null)).toBe(false);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_status: 'pending', moderation_reason: 'Held.' });
	});

	it('rejects a photo only in the state the caller expected, and forgets its key', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		await applyVisitVerdict(env.DB, key, 'published', null);
		expect(await markVisitPhotoRejected(env.DB, key, 'Rejected by a moderator.', 'pending')).toBe(false);
		expect(await markVisitPhotoRejected(env.DB, key, 'Removed by a moderator.', 'published')).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toEqual({
			visited_at: NOV,
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: 'Removed by a moderator.'
		});
		expect(await markVisitPhotoRejected(env.DB, key, 'Again.', 'any')).toBe(false);

		// An unsafe verdict on its own upload rejects whatever state it is in.
		const other = await makeUser();
		const unsafe = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, other.id, unsafe, NOV);
		expect(await markVisitPhotoPublished(env.DB, unsafe)).toBe(true);
		expect(await markVisitPhotoRejected(env.DB, unsafe, 'Unsafe.', 'any')).toBe(true);
		expect(await visitRow(bench.id, other.id)).toMatchObject({ photo_key: null, photo_status: 'rejected' });
	});

	it('approves only a pending photo and leaves missing reports alone', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		await flagTwice(bench.id);
		expect(await markVisitPhotoPublished(env.DB, key)).toBe(true);
		expect(await markVisitPhotoPublished(env.DB, key)).toBe(false);
		expect(await missingCount(bench.id)).toBe(2);
	});

	it('deletes a visit and returns the photo key it held', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await deleteVisit(env.DB, bench.id, visitor.id)).toEqual({ removed: true, photoKey: key });
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(await deleteVisit(env.DB, bench.id, visitor.id)).toEqual({ removed: false, photoKey: null });
	});

	it('finds a visit photo with its visitor and bench status', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await getVisitByPhotoKey(env.DB, key)).toEqual({ userId: visitor.id, photoStatus: 'pending', benchStatus: 'published' });
		expect(await getVisitByPhotoKey(env.DB, crypto.randomUUID())).toBeNull();
	});

	it("lists a user's visits with their benches, newest first", async () => {
		const visitor = await makeUser();
		const first = await makeBench();
		const second = await makeBench();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, first.id, visitor.id, key, NOV);
		await recordVisit(env.DB, second.id, visitor.id, DEC);
		expect(await listVisitsByUser(env.DB, visitor.id)).toEqual([
			{
				benchId: second.id,
				benchNote: 'A bench',
				benchStatus: 'published',
				benchOwnerId: second.owner.id,
				benchPhotoKey: second.photoKey,
				month: '2026-12',
				photoKey: null,
				photoStatus: null,
				moderationReason: null
			},
			{
				benchId: first.id,
				benchNote: 'A bench',
				benchStatus: 'published',
				benchOwnerId: first.owner.id,
				benchPhotoKey: first.photoKey,
				month: '2026-11',
				photoKey: key,
				photoStatus: 'pending',
				moderationReason: null
			}
		]);
	});

	it('lists every pending visit photo for review, whether or not the check decided it', async () => {
		const bench = await makeBench();
		const [undecided, held, published] = [await makeUser(), await makeUser({ displayName: 'Hilda' }), await makeUser()];
		const keys = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
		await recordVisitWithPhoto(env.DB, bench.id, undecided.id, keys[0], NOV);
		await recordVisitWithPhoto(env.DB, bench.id, held.id, keys[1], NOV + 1);
		await recordVisitWithPhoto(env.DB, bench.id, published.id, keys[2], NOV + 2);
		await applyVisitVerdict(env.DB, keys[1], 'pending', 'Held.');
		await applyVisitVerdict(env.DB, keys[2], 'published', null);
		const mine = (await listHeldVisitPhotos(env.DB)).filter((item) => item.benchId === bench.id);
		expect(mine).toEqual([
			{ photoKey: keys[0], benchId: bench.id, benchNote: 'A bench', visitorName: 'Tester', moderationReason: null },
			{ photoKey: keys[1], benchId: bench.id, benchNote: 'A bench', visitorName: 'Hilda', moderationReason: 'Held.' }
		]);
	});

	it('lists the published visit photos of benches waiting in the review queue', async () => {
		const queued = await makeBench();
		const live = await makeBench();
		const visitor = await makeUser({ displayName: 'Vera' });
		const [queuedKey, liveKey] = [crypto.randomUUID(), crypto.randomUUID()];
		for (const [bench, key] of [
			[queued, queuedKey],
			[live, liveKey]
		] as const) {
			await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
			await applyVisitVerdict(env.DB, key, 'published', null);
		}
		await setBenchStatus(env.DB, queued.id, 'pending', 'Reported by users.');
		const listed = await listPublishedVisitPhotosOfQueuedBenches(env.DB);
		expect(listed).toContainEqual({ benchId: queued.id, photoKey: queuedKey, visitorName: 'Vera' });
		expect(listed.map((item) => item.photoKey)).not.toContain(liveKey);
	});

	it('displaces nothing when a photo visit is refused, and keeps the photo it had', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await recordVisitWithPhoto(env.DB, bench.id, visitor.id, crypto.randomUUID(), DEC)).toEqual({
			committed: false,
			previousPhotoKey: null
		});
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ visited_at: NOV, photo_key: key });
	});

	it('names exactly the key each of two overlapping replacements displaced', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const [original, first, second] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, original, NOV);
		let firstWrite: VisitWrite | null = null;
		// The first replacement commits after the second has started but before its batch runs.
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						firstWrite = await recordVisitWithPhoto(env.DB, bench.id, visitor.id, first, NOV + 1);
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		const secondWrite = await recordVisitWithPhoto(db, bench.id, visitor.id, second, DEC);
		expect(firstWrite).toEqual({ committed: true, previousPhotoKey: original });
		expect(secondWrite).toEqual({ committed: true, previousPhotoKey: first });
		expect((await visitRow(bench.id, visitor.id))!.photo_key).toBe(second);
	});

	it('never applies an automated verdict to a photo that is already published', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		await markVisitPhotoPublished(env.DB, key);
		expect(await applyVisitVerdict(env.DB, key, 'pending', 'Held.')).toBe(false);
		expect(await visitRow(bench.id, visitor.id)).toEqual({
			visited_at: NOV,
			photo_key: key,
			photo_status: 'published',
			moderation_reason: null
		});
	});

	it('refuses an admin removal of a photo that is still pending', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, bench.id, visitor.id, key, NOV);
		expect(await markVisitPhotoRejected(env.DB, key, 'Removed by a moderator.', 'published')).toBe(false);
		expect(await visitRow(bench.id, visitor.id)).toEqual({
			visited_at: NOV,
			photo_key: key,
			photo_status: 'pending',
			moderation_reason: null
		});
	});

	it('leaves pending visit photos out of the queued-bench list', async () => {
		const queued = await makeBench();
		const visitor = await makeUser();
		const key = crypto.randomUUID();
		await recordVisitWithPhoto(env.DB, queued.id, visitor.id, key, NOV);
		await setBenchStatus(env.DB, queued.id, 'pending', 'Reported by users.');
		expect((await listPublishedVisitPhotosOfQueuedBenches(env.DB)).map((item) => item.photoKey)).not.toContain(key);
	});
});

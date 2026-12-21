import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { setBenchStatus } from '../app/.server/benches';
import { removeVisit } from '../app/.server/lifecycle';
import { flagMissing } from '../app/.server/missing';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { photoObjectKey } from '../app/.server/photos';
import { reserveUpload, UPLOADS_PER_DAY } from '../app/.server/ratelimit';
import { subjectKeyOfUser } from '../app/.server/subject';
import type { Moderator, User } from '../app/.server/types';
import { submitVisit, type VisitDeps, type VisitPhoto } from '../app/.server/visit-upload';
import { listHeldVisitPhotos, markVisitPhotoPublished } from '../app/.server/visits';
import {
	buildJpeg,
	makeBench,
	makeUser,
	missingCount,
	photoKeysOf,
	quietly,
	recordingBucket,
	slowModerator,
	storedObjects,
	visitRow
} from './helpers';

const photo = (): VisitPhoto => ({
	main: buildJpeg({ width: 1600, height: 1200, exif: true }),
	thumb: buildJpeg({ width: 400, height: 300 })
});
const deps = (moderator: Moderator = new FakeModerator(CLEAN), over: Partial<VisitDeps> = {}): VisitDeps => ({
	db: env.DB,
	bucket: env.PHOTOS,
	moderator,
	...over
});
const keyOf = async (benchId: string, user: User) => (await visitRow(benchId, user.id))?.photo_key ?? null;
const slotsOf = async (userId: string) => {
	const key = (await subjectKeyOfUser(env.DB, userId))!;
	return (await env.DB.prepare('SELECT COUNT(*) AS n FROM uploads WHERE subject_key = ?').bind(key).first<{ n: number }>())!.n;
};
const REPLACED = 'This photo has since been replaced or removed.';

/** The real D1, except that `before` runs to the end just before the first batch whose statements include `marker`. */
function d1RacingBatch(marker: string, before: () => Promise<void>): D1Database {
	let armed = false;
	let raced = false;
	return {
		prepare: (sql: string) => {
			if (sql.includes(marker)) armed = true;
			return env.DB.prepare(sql);
		},
		batch: async (statements: D1PreparedStatement[]) => {
			if (armed && !raced) {
				raced = true;
				await before();
			}
			return env.DB.batch(statements);
		}
	} as unknown as D1Database;
}

/** The real D1, except that preparing any SQL containing `marker` throws. */
const d1FailingOn = (marker: string) =>
	({
		prepare: (sql: string) => {
			if (sql.includes(marker)) throw new Error('D1 down');
			return env.DB.prepare(sql);
		},
		batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements)
	}) as unknown as D1Database;

describe('submitVisit', () => {
	it('records a visit without a photo and takes no upload slot', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		expect(await submitVisit(deps(), visitor, bench.id, null)).toEqual({ kind: 'visited', photo: null });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: null, photo_status: null });
		expect(await slotsOf(visitor.id)).toBe(0);
	});

	it('publishes a clean photo, stores it sanitised and takes one slot', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const moderator = new FakeModerator(CLEAN);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'published' } });
		expect(moderator.calls).toBe(2);
		const key = (await keyOf(bench.id, visitor))!;
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_status: 'published', moderation_reason: null });
		const main = await env.PHOTOS.get(photoObjectKey(key, 'main'));
		expect(new TextDecoder('latin1').decode(await main!.arrayBuffer())).not.toContain('Exif');
		expect(await storedObjects(key)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
	});

	it('holds a doubtful photo for review and still counts the visit', async () => {
		for (const verdict of [
			{ ...CLEAN, isBench: false },
			{ ...CLEAN, hasPeopleOrPlates: true }
		]) {
			const bench = await makeBench();
			const visitor = await makeUser();
			const result = await submitVisit(deps(new FakeModerator(verdict)), visitor, bench.id, photo());
			if (result.kind !== 'visited' || !result.photo) throw new Error('expected a photo outcome');
			expect(result.photo.status).toBe('pending');
			const row = (await visitRow(bench.id, visitor.id))!;
			expect(row).toMatchObject({ photo_status: 'pending', moderation_reason: result.photo.message });
			expect(await storedObjects(row.photo_key!)).toBe(2);
		}
	});

	it('rejects an unsafe photo: objects deleted, key forgotten, reason kept, visit counted', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const { bucket, puts } = recordingBucket();
		const result = await submitVisit(deps(new FakeModerator({ ...CLEAN, unsafe: true }), { bucket }), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'rejected' } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: expect.stringMatching(/inappropriate/)
		});
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
	});

	it('holds the photo for review when the check fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const result = await quietly(() => submitVisit(deps(new FakeModerator(new Error('AI down'))), visitor, bench.id, photo()));
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'pending', message: expect.stringMatching(/unavailable/) } });
	});

	it('keeps the photo on a revisit without one', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const key = await keyOf(bench.id, visitor);
		const before = (await visitRow(bench.id, visitor.id))!.visited_at;
		await submitVisit(deps(undefined, { now: () => before + 1000 }), visitor, bench.id, null);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: key, photo_status: 'published', visited_at: before + 1000 });
	});

	it('replaces the photo on a revisit with one and deletes the old objects', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const old = (await keyOf(bench.id, visitor))!;
		await submitVisit(deps(), visitor, bench.id, photo());
		const current = (await keyOf(bench.id, visitor))!;
		expect(current).not.toBe(old);
		expect(await storedObjects(old)).toBe(0);
		expect(await storedObjects(current)).toBe(2);
	});

	it('discards a verdict for a photo that was replaced while it was being checked', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const seen: { replacement?: string | null } = {};
		const moderator = slowModerator(
			async () => {
				await submitVisit(deps(), visitor, bench.id, photo());
				seen.replacement = await keyOf(bench.id, visitor);
			},
			{ ...CLEAN, isBench: false }
		);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toEqual({ kind: 'visited', photo: { status: 'rejected', message: REPLACED } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: seen.replacement,
			photo_status: 'published',
			moderation_reason: null
		});
		expect(await storedObjects(seen.replacement!)).toBe(2);
	});

	it('still rejects an unsafe photo that was approved while it was being checked', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const moderator = slowModerator(
			async () => {
				await env.DB.prepare("UPDATE visits SET photo_status = 'published' WHERE bench_id = ? AND user_id = ?")
					.bind(bench.id, visitor.id)
					.run();
			},
			{ ...CLEAN, unsafe: true }
		);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'rejected' } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: null, photo_status: 'rejected' });
	});

	it('tells the visitor an unsafe photo was replaced when a clean replacement won during the check', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const seen: { replacement?: string | null } = {};
		const moderator = slowModerator(
			async () => {
				await submitVisit(deps(), visitor, bench.id, photo());
				seen.replacement = await keyOf(bench.id, visitor);
			},
			{ ...CLEAN, unsafe: true }
		);
		const { bucket, puts } = recordingBucket();
		const result = await submitVisit(deps(moderator, { bucket }), visitor, bench.id, photo());
		expect(result).toEqual({ kind: 'visited', photo: { status: 'rejected', message: REPLACED } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: seen.replacement,
			photo_status: 'published',
			moderation_reason: null
		});
		expect(await storedObjects(seen.replacement!)).toBe(2);
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
	});

	it("keeps an admin's approval made during the check over a later hold verdict", async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const moderator = slowModerator(
			async () => {
				expect(await markVisitPhotoPublished(env.DB, (await keyOf(bench.id, visitor))!)).toBe(true);
			},
			{ ...CLEAN, isBench: false }
		);
		const result = await submitVisit(deps(moderator), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'published' } });
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_status: 'published', moderation_reason: null });
	});

	it('refuses invalid photos before taking a slot or storing anything', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const cases: VisitPhoto[] = [
			{ ...photo(), main: new Uint8Array([1, 2, 3, 4]) },
			{ ...photo(), main: buildJpeg({ pad: 1_500_001 }) },
			{ ...photo(), thumb: buildJpeg({ pad: 150_001 }) },
			{ ...photo(), main: buildJpeg({ width: 1601, height: 100 }) },
			{ ...photo(), thumb: buildJpeg({ width: 401, height: 100 }) }
		];
		for (const input of cases) {
			const moderator = new FakeModerator(CLEAN);
			expect(await submitVisit(deps(moderator), visitor, bench.id, input)).toMatchObject({ kind: 'error', httpStatus: 400 });
			expect(moderator.calls).toBe(0);
		}
		expect(await slotsOf(visitor.id)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
	});

	it('refuses a photo at the daily limit with a reset time, but still saves a visit without one', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) await reserveUpload(env.DB, visitor.id, now - 1000 + i);
		const result = await submitVisit(deps(), visitor, bench.id, photo());
		expect(result).toMatchObject({ kind: 'error', httpStatus: 429 });
		expect((result as { resetAt?: number }).resetAt).toBeGreaterThan(now);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(await submitVisit(deps(), visitor, bench.id, null)).toEqual({ kind: 'visited', photo: null });
	});

	it('gives the slot back and keeps the existing photo when storage fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const old = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		let calls = 0;
		const thumbFails = {
			put: (key: string, value: ArrayBufferView, options?: R2PutOptions) =>
				++calls === 2 ? Promise.reject(new Error('R2 down')) : bucket.put(key, value, options),
			delete: bucket.delete
		} as unknown as R2Bucket;
		const result = await quietly(() => submitVisit(deps(undefined, { bucket: thumbFails }), visitor, bench.id, photo()));
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
		expect(await keyOf(bench.id, visitor)).toBe(old);
		expect(await storedObjects(old)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
	});

	it('deletes the new objects, gives the slot back and keeps the visit when the database write fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const before = (await visitRow(bench.id, visitor.id))!;

		const { bucket, puts } = recordingBucket();
		// The visit batch fails part way through, after its upsert has run, so the whole transaction must roll back.
		let visitWrite = false;
		const db = {
			prepare: (sql: string) => {
				if (sql.includes('INSERT INTO visits')) visitWrite = true;
				return env.DB.prepare(sql);
			},
			batch: (statements: D1PreparedStatement[]) => {
				if (!visitWrite) return env.DB.batch(statements);
				const [select, upsert, ...rest] = statements;
				return env.DB.batch([select, upsert, env.DB.prepare('INSERT INTO no_such_table VALUES (1)'), ...rest]);
			}
		} as unknown as D1Database;
		const result = await quietly(() => submitVisit(deps(undefined, { db, bucket }), visitor, bench.id, photo()));
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		expect(photoKeysOf(puts).length).toBe(1);
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toEqual(before);
		expect(await storedObjects(before.photo_key!)).toBe(2);
		expect(await missingCount(bench.id)).toBe(1);
		expect(await slotsOf(visitor.id)).toBe(1);
	});

	it('answers 500 and writes nothing when the upload slot cannot be reserved', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const { bucket, puts } = recordingBucket();
		const moderator = new FakeModerator(CLEAN);
		const result = await quietly(() =>
			submitVisit(deps(moderator, { db: d1FailingOn('INSERT INTO uploads'), bucket }), visitor, bench.id, photo())
		);
		expect(result).toMatchObject({ kind: 'error', httpStatus: 500 });
		expect(puts.length).toBe(0);
		expect(moderator.calls).toBe(0);
		expect(await slotsOf(visitor.id)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
	});

	it('keeps an unsafe photo pending, with its objects, when the rejection cannot be written', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const db = d1FailingOn('UPDATE visits SET photo_key = NULL');
		const result = await quietly(() =>
			submitVisit(deps(new FakeModerator({ ...CLEAN, unsafe: true }), { db }), visitor, bench.id, photo())
		);
		expect(result).toMatchObject({ kind: 'visited', photo: { status: 'pending' } });
		const row = (await visitRow(bench.id, visitor.id))!;
		expect(row).toMatchObject({ photo_status: 'pending', moderation_reason: null });
		expect(await storedObjects(row.photo_key!)).toBe(2);
	});

	it('keeps the visit, photo and slot when the verdict cannot be written; the photo waits for review', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const db = {
			prepare: (sql: string) => {
				if (sql.includes('UPDATE visits SET photo_status')) throw new Error('D1 down');
				return env.DB.prepare(sql);
			},
			batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements)
		} as unknown as D1Database;
		const result = await quietly(() => submitVisit(deps(undefined, { db }), visitor, bench.id, photo()));
		expect(result).toEqual({
			kind: 'visited',
			photo: { status: 'pending', message: 'Thanks for visiting. Your photo is waiting for review.' }
		});
		const row = (await visitRow(bench.id, visitor.id))!;
		expect(row).toMatchObject({ photo_status: 'pending', moderation_reason: null });
		expect(await storedObjects(row.photo_key!)).toBe(2);
		expect(await slotsOf(visitor.id)).toBe(1);
		expect((await listHeldVisitPhotos(env.DB)).map((item) => item.photoKey)).toContain(row.photo_key);
	});

	it('writes nothing on a bench that is not published, and gives the slot back', async () => {
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const bench = await makeBench(status);
			const visitor = await makeUser();
			expect(await submitVisit(deps(), visitor, bench.id, null)).toMatchObject({ kind: 'error', httpStatus: 404 });
			const { bucket, puts } = recordingBucket();
			expect(await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo())).toMatchObject({ kind: 'error', httpStatus: 404 });
			for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
			expect(await slotsOf(visitor.id)).toBe(0);
			expect(await visitRow(bench.id, visitor.id)).toBeNull();
		}
	});

	it('writes nothing for a user suspended mid-request', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await env.DB.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(visitor.id).run();
		expect(await submitVisit(deps(), visitor, bench.id, null)).toMatchObject({ kind: 'error', httpStatus: 404 });
		const { bucket, puts } = recordingBucket();
		expect(await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo())).toMatchObject({ kind: 'error', httpStatus: 404 });
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
		expect(await slotsOf(visitor.id)).toBe(0);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
	});

	it('refuses an account deleted mid-request before storing anything', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(visitor.id).run();
		const { bucket, puts } = recordingBucket();
		const moderator = new FakeModerator(CLEAN);
		expect(await submitVisit(deps(moderator, { bucket }), visitor, bench.id, photo())).toMatchObject({ kind: 'error', httpStatus: 404 });
		expect(puts.length).toBe(0);
		expect(moderator.calls).toBe(0);
	});

	it('clears missing reports when the visit is saved, and not when it is refused', async () => {
		const bench = await makeBench();
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		const suspended = await makeUser();
		await env.DB.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(suspended.id).run();
		await submitVisit(deps(), suspended, bench.id, null);
		await submitVisit(deps(), suspended, bench.id, photo());
		expect(await missingCount(bench.id)).toBe(2);
		await submitVisit(deps(), await makeUser(), bench.id, photo());
		expect(await missingCount(bench.id)).toBe(0);
	});

	it('leaves only the winning photo when two replacements overlap', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const first = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		let raced = false;
		// After the outer upload has written its objects, and before its database write, a second replacement runs to the end.
		const racing = {
			put: async (key: string, value: ArrayBufferView, options?: R2PutOptions) => {
				const written = await bucket.put(key, value, options);
				if (!raced && key.endsWith('/thumb.jpg')) {
					raced = true;
					await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo());
				}
				return written;
			},
			delete: bucket.delete
		} as unknown as R2Bucket;
		await submitVisit(deps(undefined, { bucket: racing }), visitor, bench.id, photo());

		const winner = (await keyOf(bench.id, visitor))!;
		const all = [first, ...photoKeysOf(puts)];
		expect(new Set(all).size).toBe(3);
		for (const key of all) expect(await storedObjects(key)).toBe(key === winner ? 2 : 0);
	});

	it('reads the displaced key inside the write, so a replacement landing just before it is cleaned up', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const first = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		const db = d1RacingBatch('INSERT INTO visits', async () => {
			await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo());
		});
		await submitVisit(deps(undefined, { db, bucket }), visitor, bench.id, photo());

		const winner = (await keyOf(bench.id, visitor))!;
		const all = [first, ...photoKeysOf(puts)];
		expect(new Set(all).size).toBe(3);
		for (const key of all) expect(await storedObjects(key)).toBe(key === winner ? 2 : 0);
	});

	it('leaves no objects behind when a replacement lands just before a removal is written', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const first = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		const db = d1RacingBatch('DELETE FROM visits', async () => {
			await submitVisit(deps(undefined, { bucket }), visitor, bench.id, photo());
		});
		expect(await removeVisit(db, env.PHOTOS, bench.id, visitor.id)).toBe(true);

		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(photoKeysOf(puts).length).toBe(1);
		for (const key of [first, ...photoKeysOf(puts)]) expect(await storedObjects(key)).toBe(0);
	});

	it('leaves no objects behind when a removal lands before a replacement is written', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const first = (await keyOf(bench.id, visitor))!;

		const { bucket, puts } = recordingBucket();
		let raced = false;
		const racing = {
			put: async (key: string, value: ArrayBufferView, options?: R2PutOptions) => {
				const written = await bucket.put(key, value, options);
				if (!raced && key.endsWith('/thumb.jpg')) {
					raced = true;
					await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id);
				}
				return written;
			},
			delete: bucket.delete
		} as unknown as R2Bucket;
		await submitVisit(deps(undefined, { bucket: racing }), visitor, bench.id, photo());

		// The removal took the old visit and its photo; the replacement then recorded a fresh visit with its own photo.
		const current = (await keyOf(bench.id, visitor))!;
		expect(await storedObjects(first)).toBe(0);
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(key === current ? 2 : 0);
	});

	it('leaves no objects behind when a removal lands while the new photo is being checked', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const { bucket, puts } = recordingBucket();
		const moderator = slowModerator(async () => {
			await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id);
		});
		const result = await submitVisit(deps(moderator, { bucket }), visitor, bench.id, photo());
		expect(result).toEqual({ kind: 'visited', photo: { status: 'rejected', message: REPLACED } });
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		for (const key of photoKeysOf(puts)) expect(await storedObjects(key)).toBe(0);
	});
});

describe('removeVisit', () => {
	it('removes a visit and its photo whatever the bench status, and is quiet when there is nothing to remove', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const key = (await keyOf(bench.id, visitor))!;
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id)).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toBeNull();
		expect(await storedObjects(key)).toBe(0);
		expect(await removeVisit(env.DB, env.PHOTOS, bench.id, visitor.id)).toBe(false);
	});

	it('keeps the photo objects when the database removal fails', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		await submitVisit(deps(), visitor, bench.id, photo());
		const key = (await keyOf(bench.id, visitor))!;
		const db = {
			prepare: (sql: string) => env.DB.prepare(sql),
			batch: () => Promise.reject(new Error('D1 down'))
		} as unknown as D1Database;
		await expect(removeVisit(db, env.PHOTOS, bench.id, visitor.id)).rejects.toThrow('D1 down');
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: key });
		expect(await storedObjects(key)).toBe(2);
	});
});

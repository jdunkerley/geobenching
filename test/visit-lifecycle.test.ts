import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { servePhoto } from '../app/.server/access';
import { createSession, validateSession } from '../app/.server/auth/session';
import { upsertGoogleUser } from '../app/.server/auth/users';
import { getBench, getBenchDetail, setBenchStatus } from '../app/.server/benches';
import {
	approveVisitPhoto,
	banUser,
	banVisitor,
	deleteAccount,
	rejectVisitPhoto,
	removeBench,
	removeVisit,
	removeVisitPhoto
} from '../app/.server/lifecycle';
import { flagMissing } from '../app/.server/missing';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { putPhoto } from '../app/.server/photos';
import { subjectKeyFor } from '../app/.server/subject';
import type { User, Verdict } from '../app/.server/types';
import { submitVisit } from '../app/.server/visit-upload';
import { recordVisit } from '../app/.server/visits';
import { buildJpeg, makeBench, makeUser, missingCount, quietly, storedObjects, visitRow } from './helpers';

/** Records a visit with a photo and returns its key. The bench must be published. */
async function visitWithPhoto(benchId: string, visitor: User, verdict: Verdict = CLEAN): Promise<string> {
	const result = await submitVisit({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) }, visitor, benchId, {
		main: buildJpeg(),
		thumb: buildJpeg({ width: 400, height: 300 })
	});
	if (result.kind !== 'visited') throw new Error(result.message);
	return (await visitRow(benchId, visitor.id))!.photo_key!;
}

const HELD: Verdict = { ...CLEAN, isBench: false };

const isBanned = async (user: User) =>
	(await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(user.id).first<{ banned: number }>())!.banned === 1;

/** Whether the Google account behind a test user (see makeUser) is on the permanent ban list. */
const subjectBanned = async (user: User) =>
	(await env.DB.prepare('SELECT 1 AS hit FROM banned_subjects WHERE subject_key = ?')
		.bind(await subjectKeyFor(`sub-${user.id}`))
		.first()) !== null;

/** env.DB, with `before` run once just before the first batch: a change landing between a pre-read and the batch. */
function raceBeforeBatch(before: () => Promise<void>): D1Database {
	let raced = false;
	return new Proxy(env.DB, {
		get(target, prop) {
			if (prop === 'batch') {
				return async (statements: D1PreparedStatement[]) => {
					if (!raced) {
						raced = true;
						await before();
					}
					return target.batch(statements);
				};
			}
			const value = Reflect.get(target, prop);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}

function failingBucket(): R2Bucket {
	return new Proxy(env.PHOTOS, {
		get(target, prop) {
			if (prop === 'delete') return () => Promise.reject(new Error('r2 down'));
			const value = Reflect.get(target, prop);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}

describe('deletions and bans with visits', () => {
	it("deleting a bench deletes its visitors' photos", async () => {
		const bench = await makeBench();
		const keys = [await visitWithPhoto(bench.id, await makeUser()), await visitWithPhoto(bench.id, await makeUser())];
		expect(await removeBench(env.DB, env.PHOTOS, bench.id, bench.owner)).toBe(true);
		for (const key of keys) expect(await storedObjects(key)).toBe(0);
	});

	it("deleting an account deletes the user's visit photos and the visit photos on the user's benches", async () => {
		const user = await makeUser();
		const own = await makeBench('published', user);
		const elsewhere = await makeBench();
		const onOwn = await visitWithPhoto(own.id, await makeUser());
		const byUser = await visitWithPhoto(elsewhere.id, user);
		const stranger = await makeUser();
		const unrelated = await visitWithPhoto(elsewhere.id, stranger);

		await deleteAccount(env.DB, env.PHOTOS, user.id);
		expect(await storedObjects(onOwn)).toBe(0);
		expect(await storedObjects(byUser)).toBe(0);
		expect(await storedObjects(unrelated)).toBe(2);
		expect(await visitRow(elsewhere.id, stranger.id)).not.toBeNull();
		expect(await visitRow(elsewhere.id, user.id)).toBeNull();
	});

	it("deletes a visit photo that lands on the user's bench while the account is being deleted", async () => {
		const user = await makeUser();
		const own = await makeBench('published', user);
		let lateKey = '';
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						if (!lateKey) lateKey = await visitWithPhoto(own.id, await makeUser());
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		await deleteAccount(db, env.PHOTOS, user.id);
		expect(lateKey).not.toBe('');
		expect(await storedObjects(lateKey)).toBe(0);
	});

	it("a ban removes the user's visits, visit photos and flags, and keeps other people's visits to the user's benches", async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Mallory');
		const own = await makeBench('published', user);
		const elsewhere = await makeBench();
		const flagged = await makeBench();
		const byUser = await visitWithPhoto(elsewhere.id, user);
		await flagMissing(env.DB, flagged.id, user.id);
		const guest = await makeUser();
		const guestKey = await visitWithPhoto(own.id, guest);

		expect(await banUser(env.DB, env.PHOTOS, user.id)).toBe('banned');
		expect(await visitRow(elsewhere.id, user.id)).toBeNull();
		expect(await storedObjects(byUser)).toBe(0);
		expect(await missingCount(flagged.id)).toBe(0);
		// The guest's visit stays, but the bench is now rejected, so the photo is only for the guest and admins.
		expect(await visitRow(own.id, guest.id)).not.toBeNull();
		expect(await storedObjects(guestKey)).toBe(2);
		// Until Task 5 teaches access.ts about visit photos, every visit photo is a 404; this assertion starts
		// testing the access rule (published visit photo on a rejected bench: visitor and admins only) in Task 5,
		// whose own access tests cover it directly.
		const res = await servePhoto(env.DB, env.PHOTOS, null, guestKey, 'main');
		expect(res.status).toBe(404);
	});

	it('a ban deletes bench and visit photos even when the database fails after the ban batch', async () => {
		const user = await makeUser();
		const own = await makeBench('published', user);
		for (const size of ['main', 'thumb'] as const) await putPhoto(env.PHOTOS, own.photoKey, size, buildJpeg());
		const byUser = await visitWithPhoto((await makeBench()).id, user);
		expect(await storedObjects(own.photoKey)).toBe(2);
		// Any query made once the ban batch has committed fails.
		let committed = false;
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						const results = await target.batch(statements);
						committed = true;
						return results;
					};
				}
				if (prop === 'prepare' && committed)
					return () => {
						throw new Error('d1 down');
					};
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		expect(await banUser(db, env.PHOTOS, user.id)).toBe('banned');
		expect(await storedObjects(own.photoKey)).toBe(0);
		expect(await storedObjects(byUser)).toBe(0);
	});

	it('keeps the database changes when deleting visit photos fails', async () => {
		await quietly(async () => {
			const bench = await makeBench();
			const key = await visitWithPhoto(bench.id, await makeUser());
			expect(await removeVisitPhoto(env.DB, failingBucket(), key)).toBe(true);
			expect(await removeBench(env.DB, failingBucket(), bench.id, bench.owner)).toBe(true);
		});
	});
});

describe('admin visit photo actions', () => {
	it('approves and rejects only a pending photo, and removes only a published one', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const held = await visitWithPhoto(bench.id, visitor, HELD);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, held)).toBe(false);
		expect(await approveVisitPhoto(env.DB, held)).toBe(true);
		expect(await approveVisitPhoto(env.DB, held)).toBe(false);
		expect(await rejectVisitPhoto(env.DB, env.PHOTOS, held)).toBe(false);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, held)).toBe(true);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: 'Removed by a moderator.'
		});
		expect(await storedObjects(held)).toBe(0);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, held)).toBe(false);

		const other = await makeUser();
		const second = await visitWithPhoto(bench.id, other, HELD);
		expect(await rejectVisitPhoto(env.DB, env.PHOTOS, second)).toBe(true);
		expect(await visitRow(bench.id, other.id)).toMatchObject({
			photo_key: null,
			photo_status: 'rejected',
			moderation_reason: 'Rejected by a moderator.'
		});
		expect(await storedObjects(second)).toBe(0);
	});

	it('approving a held photo leaves missing reports alone', async () => {
		const bench = await makeBench();
		const key = await visitWithPhoto(bench.id, await makeUser(), HELD);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		expect(await approveVisitPhoto(env.DB, key)).toBe(true);
		expect(await missingCount(bench.id)).toBe(2);
	});

	it("lets admins see and remove the 21st visit's photo and a photo on a gone bench", async () => {
		const admin = await makeUser({ role: 'admin' });
		const bench = await makeBench();
		const oldest = await visitWithPhoto(bench.id, await makeUser());
		const later = Date.now() + 60_000;
		for (let i = 0; i < 20; i++) await recordVisit(env.DB, bench.id, (await makeUser()).id, later + i);
		expect((await getBenchDetail(env.DB, bench.id, null))!.visits.map((v) => v.photoKey)).not.toContain(oldest);
		expect((await getBenchDetail(env.DB, bench.id, admin))!.visits.map((v) => v.photoKey)).toContain(oldest);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, oldest)).toBe(true);

		const goneBench = await makeBench();
		const onGone = await visitWithPhoto(goneBench.id, await makeUser());
		await setBenchStatus(env.DB, goneBench.id, 'gone', null);
		expect((await getBenchDetail(env.DB, goneBench.id, admin))!.visits.map((v) => v.photoKey)).toContain(onGone);
		expect(await removeVisitPhoto(env.DB, env.PHOTOS, onGone)).toBe(true);
		expect(await storedObjects(onGone)).toBe(0);
	});

	it('bans a visitor found through their held photo, but never an admin', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = await visitWithPhoto(bench.id, visitor, HELD);
		expect(await banVisitor(env.DB, env.PHOTOS, key)).toBe('banned');
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(visitor.id).first<{ banned: number }>();
		expect(row!.banned).toBe(1);
		expect(await subjectBanned(visitor)).toBe(true);
		expect(await storedObjects(key)).toBe(0);

		const admin = await makeUser({ role: 'admin' });
		const adminKey = await visitWithPhoto(bench.id, admin, HELD);
		expect(await banVisitor(env.DB, env.PHOTOS, adminKey)).toBe('is_admin');
		expect(await banVisitor(env.DB, env.PHOTOS, crypto.randomUUID())).toBe('stale');
	});

	it('bans nobody from a card whose photo has since been approved, replaced or removed', async () => {
		const bench = await makeBench();

		const approved = await makeUser();
		const approvedKey = await visitWithPhoto(bench.id, approved, HELD);
		expect(await approveVisitPhoto(env.DB, approvedKey)).toBe(true);
		expect(await banVisitor(env.DB, env.PHOTOS, approvedKey)).toBe('stale');
		expect(await isBanned(approved)).toBe(false);
		expect(await storedObjects(approvedKey)).toBe(2);

		const replaced = await makeUser();
		const oldKey = await visitWithPhoto(bench.id, replaced, HELD);
		const newKey = await visitWithPhoto(bench.id, replaced, HELD);
		expect(newKey).not.toBe(oldKey);
		expect(await banVisitor(env.DB, env.PHOTOS, oldKey)).toBe('stale');
		expect(await isBanned(replaced)).toBe(false);
		expect(await visitRow(bench.id, replaced.id)).toMatchObject({ photo_key: newKey, photo_status: 'pending' });

		const rejected = await makeUser();
		const rejectedKey = await visitWithPhoto(bench.id, rejected, HELD);
		expect(await rejectVisitPhoto(env.DB, env.PHOTOS, rejectedKey)).toBe(true);
		expect(await banVisitor(env.DB, env.PHOTOS, rejectedKey)).toBe('stale');
		expect(await isBanned(rejected)).toBe(false);

		const removed = await makeUser();
		const removedKey = await visitWithPhoto(bench.id, removed, HELD);
		expect(await removeVisit(env.DB, env.PHOTOS, bench.id, removed.id)).toBe(true);
		expect(await banVisitor(env.DB, env.PHOTOS, removedKey)).toBe('stale');
		expect(await isBanned(removed)).toBe(false);
	});

	it('bans nobody when the photo is approved between finding the visitor and banning', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = await visitWithPhoto(bench.id, visitor, HELD);
		const { token } = await createSession(env.DB, visitor.id);
		const own = await makeBench('published', visitor);
		const flagged = await makeBench();
		expect(await flagMissing(env.DB, flagged.id, visitor.id)).toBe('flagged');
		// The approval lands after banVisitor has looked the visitor up, just before its ban batch runs.
		const db = raceBeforeBatch(async () => {
			expect(await approveVisitPhoto(env.DB, key)).toBe(true);
		});
		expect(await banVisitor(db, env.PHOTOS, key)).toBe('stale');
		expect(await isBanned(visitor)).toBe(false);
		expect(await subjectBanned(visitor)).toBe(false);
		expect(await validateSession(env.DB, token)).not.toBeNull();
		expect((await getBench(env.DB, own.id))!.status).toBe('published');
		expect(await missingCount(flagged.id)).toBe(1);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: key, photo_status: 'published' });
		expect(await storedObjects(key)).toBe(2);
	});

	it('bans nobody when the visitor is made an admin between finding them and banning', async () => {
		const bench = await makeBench();
		const visitor = await makeUser();
		const key = await visitWithPhoto(bench.id, visitor, HELD);
		const db = raceBeforeBatch(async () => {
			await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(visitor.id).run();
		});
		expect(await banVisitor(db, env.PHOTOS, key)).toBe('stale');
		expect(await isBanned(visitor)).toBe(false);
		expect(await subjectBanned(visitor)).toBe(false);
		expect(await visitRow(bench.id, visitor.id)).toMatchObject({ photo_key: key, photo_status: 'pending' });
		expect(await storedObjects(key)).toBe(2);
	});
});

import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { createSession, validateSession } from '../app/.server/auth/session';
import { upsertGoogleUser } from '../app/.server/auth/users';
import { getBench, listByUser } from '../app/.server/benches';
import { approveBench, banBenchOwner, banUser, deleteAccount, rejectBench, removeBench } from '../app/.server/lifecycle';
import { flagMissing, markGone, missingRevision } from '../app/.server/missing';
import { CLEAN, FakeModerator, FakeTextChecker } from '../app/.server/moderation/fake';
import { getPhoto } from '../app/.server/photos';
import { queueRevision, reportBench } from '../app/.server/reports';
import { subjectKeyFor } from '../app/.server/subject';
import type { User } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

async function upload(owner: User, verdict = CLEAN) {
	const result = await createBench(
		{ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict), textChecker: new FakeTextChecker() },
		owner,
		{
			main: buildJpeg(),
			thumb: buildJpeg({ width: 400, height: 300 }),
			lat: 1,
			lng: 1,
			note: null
		}
	);
	if (result.kind !== 'created') throw new Error(result.message);
	return (await getBench(env.DB, result.benchId))!;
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

async function withQuietErrors(fn: () => Promise<void>) {
	const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		await fn();
		expect(spy).toHaveBeenCalled();
	} finally {
		spy.mockRestore();
	}
}

describe('lifecycle', () => {
	it('lets the owner or an admin remove a bench and its photos, but nobody else', async () => {
		const owner = await makeUser();
		const stranger = await makeUser();
		const admin = await makeUser({ role: 'admin' });
		const a = await upload(owner);
		const b = await upload(owner);

		expect(await removeBench(env.DB, env.PHOTOS, a.id, stranger)).toBe(false);
		expect(await getBench(env.DB, a.id)).not.toBeNull();

		expect(await removeBench(env.DB, env.PHOTOS, a.id, owner)).toBe(true);
		expect(await getBench(env.DB, a.id)).toBeNull();
		expect(await getPhoto(env.PHOTOS, a.photoKey, 'main')).toBeNull();

		expect(await removeBench(env.DB, env.PHOTOS, b.id, admin)).toBe(true);
		expect(await getPhoto(env.PHOTOS, b.photoKey, 'main')).toBeNull();
		expect(await removeBench(env.DB, env.PHOTOS, 'missing', admin)).toBe(false);
	});

	it('approves a held bench and clears its reports', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		await reportBench(env.DB, bench.id, await makeUser(), 'a');
		await reportBench(env.DB, bench.id, await makeUser(), 'b');
		await approveBench(env.DB, bench.id, await queueRevision(env.DB, bench.id));
		expect((await getBench(env.DB, bench.id))!).toMatchObject({ status: 'published', moderationReason: null });
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(bench.id).first<{ n: number }>();
		expect(reports!.n).toBe(0);
	});

	it('rejects a bench and deletes its photos', async () => {
		const bench = await upload(await makeUser(), { ...CLEAN, isBench: false });
		expect(await rejectBench(env.DB, env.PHOTOS, bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).toBeNull();
	});

	it('a stale reject leaves a bench another admin has marked gone, and its photos, alone', async () => {
		const bench = await upload(await makeUser());
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		await flagMissing(env.DB, bench.id, (await makeUser()).id);
		expect(await markGone(env.DB, bench.id, await missingRevision(env.DB, bench.id))).toBe(true);
		expect(await rejectBench(env.DB, env.PHOTOS, bench.id, await queueRevision(env.DB, bench.id))).toBe(false);
		expect((await getBench(env.DB, bench.id))!.status).toBe('gone');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).not.toBeNull();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).not.toBeNull();
	});

	it('bans a user: benches rejected, photos gone, sessions ended', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		const { token } = await createSession(env.DB, owner.id);
		await banUser(env.DB, env.PHOTOS, owner.id);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await validateSession(env.DB, token)).toBeNull();
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(owner.id).first<{ banned: number }>();
		expect(row!.banned).toBe(1);
		const banned = await env.DB.prepare('SELECT 1 AS hit FROM banned_subjects WHERE subject_key = ?')
			.bind(await subjectKeyFor(`sub-${owner.id}`))
			.first();
		expect(banned).not.toBeNull();
	});

	it('keeps a ban when the banned user deletes the account and signs in again', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const { user } = await upsertGoogleUser(env.DB, sub, 'Mallory');
		await banUser(env.DB, env.PHOTOS, user.id);
		await deleteAccount(env.DB, env.PHOTOS, user.id);

		const again = await upsertGoogleUser(env.DB, sub, 'Mallory');
		expect(again.created).toBe(true);
		expect(again.user.banned).toBe(true);

		const unrelated = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Grace');
		expect(unrelated.user.banned).toBe(false);
	});

	it('deletes an account with its benches, photos, sessions and reports', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		const other = await upload(await makeUser());
		await reportBench(env.DB, other.id, owner, 'x');
		const { token } = await createSession(env.DB, owner.id);

		await deleteAccount(env.DB, env.PHOTOS, owner.id);

		expect(await listByUser(env.DB, owner.id)).toEqual([]);
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await validateSession(env.DB, token)).toBeNull();
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE user_id = ?').bind(owner.id).first<{ n: number }>();
		expect(reports!.n).toBe(0);
		const user = await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(owner.id).first();
		expect(user).toBeNull();
	});

	it('only approves benches that are pending', async () => {
		const owner = await makeUser();
		// Held by the check, so it is pending and the queue's Reject applies.
		const rejected = await upload(owner, { ...CLEAN, isBench: false });
		expect(await rejectBench(env.DB, env.PHOTOS, rejected.id, await queueRevision(env.DB, rejected.id))).toBe(true);
		await approveBench(env.DB, rejected.id, await queueRevision(env.DB, rejected.id));
		expect((await getBench(env.DB, rejected.id))!.status).toBe('rejected');

		const live = await upload(owner);
		await approveBench(env.DB, live.id, await queueRevision(env.DB, live.id));
		expect((await getBench(env.DB, live.id))!.status).toBe('published');
		await reportBench(env.DB, live.id, await makeUser(), 'a');
		await approveBench(env.DB, live.id, await queueRevision(env.DB, live.id));
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(live.id).first<{ n: number }>();
		expect(reports!.n).toBe(1);
	});

	it('keeps the database change when the photo delete fails', async () => {
		await withQuietErrors(async () => {
			const bench = await upload(await makeUser(), { ...CLEAN, isBench: false });
			expect(await rejectBench(env.DB, failingBucket(), bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
			expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		});
		await withQuietErrors(async () => {
			const owner = await makeUser();
			const bench = await upload(owner);
			expect(await removeBench(env.DB, failingBucket(), bench.id, owner)).toBe(true);
			expect(await getBench(env.DB, bench.id)).toBeNull();
		});
		await withQuietErrors(async () => {
			const owner = await makeUser();
			const bench = await upload(owner);
			await banUser(env.DB, failingBucket(), owner.id);
			expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		});
		await withQuietErrors(async () => {
			const owner = await makeUser();
			const bench = await upload(owner);
			await deleteAccount(env.DB, failingBucket(), owner.id);
			expect(await getBench(env.DB, bench.id)).toBeNull();
		});
	});

	it('does not ban admins and leaves other users benches alone', async () => {
		const admin = await makeUser({ role: 'admin' });
		const adminBench = await upload(admin);
		await banUser(env.DB, env.PHOTOS, admin.id);
		expect((await getBench(env.DB, adminBench.id))!.status).not.toBe('rejected');
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(admin.id).first<{ banned: number }>();
		expect(row!.banned).toBe(0);

		const other = await upload(await makeUser());
		await banUser(env.DB, env.PHOTOS, (await makeUser()).id);
		expect((await getBench(env.DB, other.id))!.status).not.toBe('rejected');
		expect(await getPhoto(env.PHOTOS, other.photoKey, 'main')).not.toBeNull();
	});

	it('bans the recreated account when the user deletes and signs in again mid-ban', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const { user } = await upsertGoogleUser(env.DB, sub, 'Ada');
		let recreatedId = '';
		// The account is swapped for a fresh one after the ban has read it but before its writes run.
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						await deleteAccount(env.DB, env.PHOTOS, user.id);
						recreatedId = (await upsertGoogleUser(env.DB, sub, 'Ada')).user.id;
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		await banUser(db, env.PHOTOS, user.id);
		expect(recreatedId).not.toBe(user.id);
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(recreatedId).first<{ banned: number }>();
		expect(row!.banned).toBe(1);
		expect((await upsertGoogleUser(env.DB, sub, 'Ada')).user.banned).toBe(true);
	});

	it('keeps the reports of a bench that was not pending when approve ran', async () => {
		const owner = await makeUser();
		const reporter = await makeUser();
		const bench = await upload(owner);
		expect(await reportBench(env.DB, bench.id, reporter, 'Not a bench')).toBe('reported');
		await approveBench(env.DB, bench.id, await queueRevision(env.DB, bench.id));
		const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(bench.id).first<{ n: number }>();
		expect(left!.n).toBe(1);
	});

	it('says so when there was nobody to ban, and never bans an admin', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		expect(await banBenchOwner(env.DB, env.PHOTOS, bench.id)).toBe('banned');
		const row = await env.DB.prepare('SELECT banned FROM users WHERE id = ?').bind(owner.id).first<{ banned: number }>();
		expect(row!.banned).toBe(1);

		expect(await banBenchOwner(env.DB, env.PHOTOS, 'no-such-bench')).toBe('not_found');
		expect(await banUser(env.DB, env.PHOTOS, 'no-such-user')).toBe('not_found');

		const admin = await makeUser({ role: 'admin' });
		const adminBench = await upload(admin);
		expect(await banBenchOwner(env.DB, env.PHOTOS, adminBench.id)).toBe('is_admin');
		expect((await getBench(env.DB, adminBench.id))!.status).toBe('published');
	});

	it('reports not_found when the owner deleted the account before the ban', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		await deleteAccount(env.DB, env.PHOTOS, owner.id);
		expect(await banBenchOwner(env.DB, env.PHOTOS, bench.id)).toBe('not_found');
	});

	it('deletes the photos of a bench that was added while the account was being deleted', async () => {
		const owner = await makeUser();
		let lateKey = '';
		// A bench lands after deleteAccount has started but before its transaction runs.
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						lateKey = (await upload(owner)).photoKey;
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		await deleteAccount(db, env.PHOTOS, owner.id);
		expect(lateKey).not.toBe('');
		expect(await getPhoto(env.PHOTOS, lateKey, 'main')).toBeNull();
		expect(await getPhoto(env.PHOTOS, lateKey, 'thumb')).toBeNull();
	});

	it('refuses an approval from a queue page loaded before the bench was reported again', async () => {
		const owner = await makeUser();
		const bench = await upload(owner, { ...CLEAN, isBench: false });
		const seenByOldTab = await queueRevision(env.DB, bench.id);

		// Approved from another tab, then reported twice and taken down again.
		expect(await approveBench(env.DB, bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
		await reportBench(env.DB, bench.id, await makeUser(), 'a');
		await reportBench(env.DB, bench.id, await makeUser(), 'b');
		expect((await getBench(env.DB, bench.id))!.status).toBe('pending');

		// The old tab's Approve must not republish it or hide the new reports.
		expect(await approveBench(env.DB, bench.id, seenByOldTab)).toBe(false);
		expect((await getBench(env.DB, bench.id))!).toMatchObject({ status: 'pending', moderationReason: 'Reported by users.' });
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(bench.id).first<{ n: number }>();
		expect(reports!.n).toBe(2);

		// A reloaded page carries the current revision and can approve.
		expect(await approveBench(env.DB, bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
		expect((await getBench(env.DB, bench.id))!).toMatchObject({ status: 'published', moderationReason: null });
	});

	it('gives every stay in the queue a different revision, including repeated admin takedowns', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		const seen = new Set<string>();
		for (let i = 0; i < 2; i++) {
			await reportBench(env.DB, bench.id, await makeUser({ role: 'admin' }), 'Takedown', Date.now() + i);
			const revision = await queueRevision(env.DB, bench.id);
			seen.add(revision);
			expect(await approveBench(env.DB, bench.id, revision)).toBe(true);
		}
		expect(seen.size).toBe(2);
		expect(await queueRevision(env.DB, 'no-such-bench')).toBe('');
	});

	it('gives a new revision to a later takedown even when every reporter has since deleted their account', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		const takenDownWithNoReportsLeft = async () => {
			const reporters = [await makeUser(), await makeUser()];
			for (const reporter of reporters) await reportBench(env.DB, bench.id, reporter, 'x');
			expect((await getBench(env.DB, bench.id))!.status).toBe('pending');
			for (const reporter of reporters) await deleteAccount(env.DB, env.PHOTOS, reporter.id);
			return queueRevision(env.DB, bench.id);
		};

		const first = await takenDownWithNoReportsLeft();
		expect(await approveBench(env.DB, bench.id, first)).toBe(true);
		const second = await takenDownWithNoReportsLeft();

		// Same reason, no reports either time: only the takedown token tells the two stays apart.
		expect(second).not.toBe(first);
		expect(await approveBench(env.DB, bench.id, first)).toBe(false);
		expect((await getBench(env.DB, bench.id))!.status).toBe('pending');
	});
	it('refuses a reject from a queue page loaded before the bench was approved and reported again', async () => {
		const bench = await upload(await makeUser(), { ...CLEAN, isBench: false });
		const seenByOldTab = await queueRevision(env.DB, bench.id);
		expect(await approveBench(env.DB, bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
		await reportBench(env.DB, bench.id, await makeUser(), 'a');
		await reportBench(env.DB, bench.id, await makeUser(), 'b');
		expect((await getBench(env.DB, bench.id))!.status).toBe('pending');

		// The old card must not reject the new queue entry or delete its photos.
		expect(await rejectBench(env.DB, env.PHOTOS, bench.id, seenByOldTab)).toBe(false);
		expect((await getBench(env.DB, bench.id))!.status).toBe('pending');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).not.toBeNull();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).not.toBeNull();

		// A reloaded page carries the current revision and can reject.
		expect(await rejectBench(env.DB, env.PHOTOS, bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
	});

	it('rejects a bench an admin has taken down', async () => {
		const bench = await upload(await makeUser());
		await reportBench(env.DB, bench.id, await makeUser({ role: 'admin' }), 'Takedown');
		expect((await getBench(env.DB, bench.id))!.status).toBe('pending');
		expect(await rejectBench(env.DB, env.PHOTOS, bench.id, await queueRevision(env.DB, bench.id))).toBe(true);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
	});
});

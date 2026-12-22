import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { upsertGoogleUser } from '../app/.server/auth/users';
import { getBench } from '../app/.server/benches';
import { deleteAccount, removeBench } from '../app/.server/lifecycle';
import { CLEAN, FakeModerator, FakeTextChecker } from '../app/.server/moderation/fake';
import { releaseUpload, reserveUpload, UPLOADS_PER_DAY } from '../app/.server/ratelimit';
import { subjectKeyFor, subjectKeyOfUser } from '../app/.server/subject';
import type { User } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

const DAY = 86_400_000;

async function upload(user: User) {
	const result = await createBench(
		{ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(CLEAN), textChecker: new FakeTextChecker() },
		user,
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

describe('subject keys', () => {
	it('is the SHA-256 hex of the Google account id and is found from the user', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const key = await subjectKeyFor(sub);
		expect(key).toMatch(/^[0-9a-f]{64}$/);
		expect(key).not.toContain(sub);
		const { user } = await upsertGoogleUser(env.DB, sub, 'Ada');
		expect(await subjectKeyOfUser(env.DB, user.id)).toBe(key);
		expect(await subjectKeyOfUser(env.DB, 'missing')).toBeNull();
	});
});

describe('upload limit', () => {
	it('allows uploads below the limit and blocks at the limit until the oldest ages out', async () => {
		const user = await makeUser();
		const start = 1_000_000_000;
		for (let i = 0; i < UPLOADS_PER_DAY; i++) {
			expect((await reserveUpload(env.DB, user.id, start + i)).ok).toBe(true);
		}
		expect(await reserveUpload(env.DB, user.id, start + 100)).toEqual({ ok: false, reason: 'limit', resetAt: start + DAY });
		expect((await reserveUpload(env.DB, user.id, start + DAY)).ok).toBe(true);
	});

	it('prunes rows older than 24 hours when reserving', async () => {
		const user = await makeUser();
		const key = (await subjectKeyOfUser(env.DB, user.id))!;
		const start = 2_000_000_000;
		await reserveUpload(env.DB, user.id, start);
		await reserveUpload(env.DB, user.id, start + DAY + 1);
		const rows = await env.DB.prepare('SELECT created_at FROM uploads WHERE subject_key = ?').bind(key).all<{ created_at: number }>();
		expect(rows.results.map((r) => r.created_at)).toEqual([start + DAY + 1]);
	});

	it('does not free a slot when a bench is deleted', async () => {
		const user = await makeUser();
		const benches = [];
		for (let i = 0; i < UPLOADS_PER_DAY; i++) benches.push(await upload(user));
		expect(await removeBench(env.DB, env.PHOTOS, benches[0].id, user)).toBe(true);
		expect(await reserveUpload(env.DB, user.id, Date.now())).toMatchObject({ ok: false, reason: 'limit' });
	});

	it('still counts earlier uploads after the account is deleted and signs in again', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const { user } = await upsertGoogleUser(env.DB, sub, 'Ada');
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) await reserveUpload(env.DB, user.id, now - 1000 + i);
		await deleteAccount(env.DB, env.PHOTOS, user.id);

		const again = await upsertGoogleUser(env.DB, sub, 'Ada');
		expect(again.created).toBe(true);
		expect(again.user.id).not.toBe(user.id);
		expect(await reserveUpload(env.DB, again.user.id, now)).toEqual({ ok: false, reason: 'limit', resetAt: now - 1000 + DAY });
	});

	it('does not count another user’s uploads', async () => {
		const busy = await makeUser();
		const other = await makeUser();
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) await reserveUpload(env.DB, busy.id, now + i);
		expect((await reserveUpload(env.DB, other.id, now + 100)).ok).toBe(true);
	});

	it('prunes expired rows of other subjects too, so no hash outlives the window', async () => {
		const gone = await makeUser();
		const active = await makeUser();
		const goneKey = (await subjectKeyOfUser(env.DB, gone.id))!;
		const now = Date.now();
		await env.DB.prepare('INSERT INTO uploads (id, subject_key, created_at) VALUES (?, ?, ?)')
			.bind(crypto.randomUUID(), goneKey, now - DAY - 1)
			.run();
		await reserveUpload(env.DB, active.id, now);
		const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM uploads WHERE subject_key = ?').bind(goneKey).first<{ n: number }>();
		expect(left!.n).toBe(0);
	});

	it('reserves at most the daily limit and reports when the next slot frees up', async () => {
		const user = await makeUser();
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) expect((await reserveUpload(env.DB, user.id, now + i)).ok).toBe(true);
		expect(await reserveUpload(env.DB, user.id, now + 100)).toEqual({ ok: false, reason: 'limit', resetAt: now + DAY });
		expect(await reserveUpload(env.DB, 'no-such-user', now)).toEqual({ ok: false, reason: 'no_owner' });
	});

	it('gives a slot back when it is released', async () => {
		const user = await makeUser();
		const slot = await reserveUpload(env.DB, user.id, Date.now());
		if (!slot.ok) throw new Error('expected a slot');
		await releaseUpload(env.DB, slot.id);
		const key = (await subjectKeyOfUser(env.DB, user.id))!;
		const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM uploads WHERE subject_key = ?').bind(key).first<{ n: number }>();
		expect(left!.n).toBe(0);
	});

	it('takes no slot when the account is deleted between the lookup and the reservation', async () => {
		const user = await makeUser();
		const key = (await subjectKeyOfUser(env.DB, user.id))!;
		const db = new Proxy(env.DB, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						await deleteAccount(env.DB, env.PHOTOS, user.id);
						return target.batch(statements);
					};
				}
				const value = Reflect.get(target, prop);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		expect(await reserveUpload(db, user.id, Date.now())).toEqual({ ok: false, reason: 'no_owner' });
		const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM uploads WHERE subject_key = ?').bind(key).first<{ n: number }>();
		expect(left!.n).toBe(0);
	});
});

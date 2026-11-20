import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { upsertGoogleUser } from '../app/.server/auth/users';
import { getBench } from '../app/.server/benches';
import { deleteAccount, removeBench } from '../app/.server/lifecycle';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { checkUploadLimit, recordUpload, UPLOADS_PER_DAY } from '../app/.server/ratelimit';
import { subjectKeyFor, subjectKeyOfUser } from '../app/.server/subject';
import type { User } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

const DAY = 86_400_000;

async function upload(user: User) {
	const result = await createBench({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(CLEAN) }, user, {
		main: buildJpeg(),
		thumb: buildJpeg({ width: 400, height: 300 }),
		lat: 1,
		lng: 1,
		note: null
	});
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
			expect(await checkUploadLimit(env.DB, user.id, start + i)).toEqual({ ok: true });
			await recordUpload(env.DB, user.id, start + i);
		}
		expect(await checkUploadLimit(env.DB, user.id, start + 100)).toEqual({ ok: false, resetAt: start + DAY });
		expect(await checkUploadLimit(env.DB, user.id, start + DAY)).toEqual({ ok: true });
	});

	it('prunes rows older than 24 hours when recording', async () => {
		const user = await makeUser();
		const key = (await subjectKeyOfUser(env.DB, user.id))!;
		const start = 2_000_000_000;
		await recordUpload(env.DB, user.id, start);
		await recordUpload(env.DB, user.id, start + DAY + 1);
		const rows = await env.DB.prepare('SELECT created_at FROM uploads WHERE subject_key = ?').bind(key).all<{ created_at: number }>();
		expect(rows.results.map((r) => r.created_at)).toEqual([start + DAY + 1]);
	});

	it('does not free a slot when a bench is deleted', async () => {
		const user = await makeUser();
		const benches = [];
		for (let i = 0; i < UPLOADS_PER_DAY; i++) benches.push(await upload(user));
		expect(await removeBench(env.DB, env.PHOTOS, benches[0].id, user)).toBe(true);
		expect((await checkUploadLimit(env.DB, user.id, Date.now())).ok).toBe(false);
	});

	it('still counts earlier uploads after the account is deleted and signs in again', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const { user } = await upsertGoogleUser(env.DB, sub, 'Ada');
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) await recordUpload(env.DB, user.id, now - 1000 + i);
		await deleteAccount(env.DB, env.PHOTOS, user.id);

		const again = await upsertGoogleUser(env.DB, sub, 'Ada');
		expect(again.created).toBe(true);
		expect(again.user.id).not.toBe(user.id);
		expect(await checkUploadLimit(env.DB, again.user.id, now)).toEqual({ ok: false, resetAt: now - 1000 + DAY });
	});

	it('does not count another user’s uploads', async () => {
		const busy = await makeUser();
		const other = await makeUser();
		const now = Date.now();
		for (let i = 0; i < UPLOADS_PER_DAY; i++) await recordUpload(env.DB, busy.id, now + i);
		expect(await checkUploadLimit(env.DB, other.id, now + 100)).toEqual({ ok: true });
	});
});

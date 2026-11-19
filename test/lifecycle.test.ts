import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createSession, validateSession } from '../app/.server/auth/session';
import { getBench, listByUser } from '../app/.server/benches';
import { approveBench, banUser, deleteAccount, rejectBench, removeBench } from '../app/.server/lifecycle';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { getPhoto } from '../app/.server/photos';
import { reportBench } from '../app/.server/reports';
import type { User } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

async function upload(owner: User, verdict = CLEAN) {
	const result = await createBench(
		{ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) },
		owner,
		{ main: buildJpeg(), thumb: buildJpeg({ width: 400, height: 300 }), lat: 1, lng: 1, note: null }
	);
	if (result.kind !== 'created') throw new Error(result.message);
	return (await getBench(env.DB, result.benchId))!;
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
		expect(await removeBench(env.DB, env.PHOTOS, 'missing', admin)).toBe(false);
	});

	it('approves a held bench and clears its reports', async () => {
		const owner = await makeUser();
		const bench = await upload(owner);
		await reportBench(env.DB, bench.id, await makeUser(), 'a');
		await reportBench(env.DB, bench.id, await makeUser(), 'b');
		await approveBench(env.DB, bench.id);
		expect((await getBench(env.DB, bench.id))!).toMatchObject({ status: 'published', moderationReason: null });
		const reports = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(bench.id).first<{ n: number }>();
		expect(reports!.n).toBe(0);
	});

	it('rejects a bench and deletes its photos', async () => {
		const bench = await upload(await makeUser(), { ...CLEAN, isBench: false });
		await rejectBench(env.DB, env.PHOTOS, bench.id);
		expect((await getBench(env.DB, bench.id))!.status).toBe('rejected');
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'main')).toBeNull();
		expect(await getPhoto(env.PHOTOS, bench.photoKey, 'thumb')).toBeNull();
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
});

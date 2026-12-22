import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { canViewPhoto, servePhoto } from '../app/.server/access';
import { getBench, setBenchStatus } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { createBench } from '../app/.server/upload';
import { buildJpeg, makeUser } from './helpers';

async function upload(verdict = CLEAN) {
	const owner = await makeUser();
	const result = await createBench({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) }, owner, {
		main: buildJpeg(),
		thumb: buildJpeg({ width: 400, height: 300 }),
		lat: 1,
		lng: 1,
		note: null
	});
	if (result.kind !== 'created') throw new Error(result.message);
	return { owner, bench: (await getBench(env.DB, result.benchId))! };
}

describe('canViewPhoto', () => {
	const owner = { id: 'o', displayName: 'O', role: 'user' as const, banned: false };
	const other = { id: 'x', displayName: 'X', role: 'user' as const, banned: false };
	const admin = { id: 'a', displayName: 'A', role: 'admin' as const, banned: false };

	it('lets anyone see the photo of a bench that is gone', () => {
		expect(canViewPhoto({ status: 'gone', userId: 'o' }, null)).toBe(true);
	});

	it('lets anyone see published photos', () => {
		expect(canViewPhoto({ status: 'published', userId: 'o' }, null)).toBe(true);
	});
	it('limits pending photos to the owner and admins', () => {
		const bench = { status: 'pending' as const, userId: 'o' };
		expect(canViewPhoto(bench, null)).toBe(false);
		expect(canViewPhoto(bench, other)).toBe(false);
		expect(canViewPhoto(bench, owner)).toBe(true);
		expect(canViewPhoto(bench, admin)).toBe(true);
	});
	it('hides rejected photos from everyone', () => {
		expect(canViewPhoto({ status: 'rejected', userId: 'o' }, owner)).toBe(false);
		expect(canViewPhoto({ status: 'rejected', userId: 'o' }, admin)).toBe(false);
	});
});

describe('servePhoto', () => {
	it('serves a published photo publicly, cached for one day', async () => {
		const { bench } = await upload();
		const res = await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'thumb');
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/jpeg');
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
		await res.arrayBuffer();
	});

	it('serves the photo of a bench that is gone publicly', async () => {
		const { bench } = await upload();
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		const res = await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main');
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
		await res.arrayBuffer();
	});

	it('serves a pending photo to its owner without caching, and 404s for others', async () => {
		const { owner, bench } = await upload({ ...CLEAN, isBench: false });
		const stranger = await makeUser();
		const mine = await servePhoto(env.DB, env.PHOTOS, owner, bench.photoKey, 'main');
		expect(mine.status).toBe(200);
		expect(mine.headers.get('cache-control')).toBe('private, no-store');
		await mine.arrayBuffer();
		expect((await servePhoto(env.DB, env.PHOTOS, stranger, bench.photoKey, 'main')).status).toBe(404);
		expect((await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main')).status).toBe(404);
	});

	it('stops serving a photo that returns to pending', async () => {
		const { bench } = await upload();
		await setBenchStatus(env.DB, bench.id, 'pending', 'Reported by users');
		expect((await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main')).status).toBe(404);
	});

	it('404s for a rejected bench', async () => {
		const { bench } = await upload();
		await setBenchStatus(env.DB, bench.id, 'rejected', 'Removed');
		const res = await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'main');
		expect(res.status).toBe(404);
	});

	it('marks 404s as not cacheable', async () => {
		const res = await servePhoto(env.DB, env.PHOTOS, null, crypto.randomUUID(), 'main');
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});

	it('404s for unknown keys and invalid sizes', async () => {
		const { bench } = await upload();
		expect((await servePhoto(env.DB, env.PHOTOS, null, crypto.randomUUID(), 'main')).status).toBe(404);
		expect((await servePhoto(env.DB, env.PHOTOS, null, bench.photoKey, 'original')).status).toBe(404);
		expect((await servePhoto(env.DB, env.PHOTOS, null, '../etc', 'main')).status).toBe(404);
	});
});

import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { canViewPhoto, servePhoto, visitPhotoAccess } from '../app/.server/access';
import { getBench, setBenchStatus } from '../app/.server/benches';
import { CLEAN, FakeModerator, FakeTextChecker } from '../app/.server/moderation/fake';
import type { Verdict } from '../app/.server/types';
import { createBench } from '../app/.server/upload';
import { submitVisit } from '../app/.server/visit-upload';
import { markVisitPhotoRejected } from '../app/.server/visits';
import { buildJpeg, makeUser, visitRow } from './helpers';

async function upload(verdict = CLEAN) {
	const owner = await makeUser();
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

describe('visit photo access', () => {
	const visitor = { id: 'v', displayName: 'V', role: 'user' as const, banned: false };
	const other = { id: 'x', displayName: 'X', role: 'user' as const, banned: false };
	const admin = { id: 'a', displayName: 'A', role: 'admin' as const, banned: false };

	it('follows the access table', () => {
		const published = { userId: 'v', photoStatus: 'published' as const };
		for (const benchStatus of ['published', 'gone'] as const) {
			expect(visitPhotoAccess({ ...published, benchStatus }, null)).toBe('public');
		}
		for (const benchStatus of ['pending', 'rejected'] as const) {
			expect(visitPhotoAccess({ ...published, benchStatus }, null)).toBeNull();
			expect(visitPhotoAccess({ ...published, benchStatus }, other)).toBeNull();
			expect(visitPhotoAccess({ ...published, benchStatus }, visitor)).toBe('private');
			expect(visitPhotoAccess({ ...published, benchStatus }, admin)).toBe('private');
		}
		for (const benchStatus of ['published', 'pending', 'rejected', 'gone'] as const) {
			const pending = { userId: 'v', photoStatus: 'pending' as const, benchStatus };
			expect(visitPhotoAccess(pending, null)).toBeNull();
			expect(visitPhotoAccess(pending, other)).toBeNull();
			expect(visitPhotoAccess(pending, visitor)).toBe('private');
			expect(visitPhotoAccess(pending, admin)).toBe('private');
		}
	});

	async function visitPhoto(verdict: Verdict = CLEAN) {
		const { bench } = await upload();
		const person = await makeUser();
		const result = await submitVisit({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(verdict) }, person, bench.id, {
			main: buildJpeg(),
			thumb: buildJpeg({ width: 400, height: 300 })
		});
		if (result.kind !== 'visited') throw new Error(result.message);
		return { bench, person, key: (await visitRow(bench.id, person.id))!.photo_key! };
	}

	const fetchAs = async (viewer: Parameters<typeof servePhoto>[2], key: string) => {
		const res = await servePhoto(env.DB, env.PHOTOS, viewer, key, 'main');
		await res.arrayBuffer();
		return { status: res.status, cache: res.headers.get('cache-control'), type: res.headers.get('content-type') };
	};

	it('serves a published visit photo publicly for a published or gone bench', async () => {
		const { bench, key } = await visitPhoto();
		expect(await fetchAs(null, key)).toEqual({ status: 200, cache: 'public, max-age=86400', type: 'image/jpeg' });
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect(await fetchAs(null, key)).toMatchObject({ status: 200, cache: 'public, max-age=86400' });
	});

	it('limits a published visit photo on a pending or rejected bench to the visitor and admins', async () => {
		const { bench, person, key } = await visitPhoto();
		const adminUser = await makeUser({ role: 'admin' });
		for (const status of ['pending', 'rejected'] as const) {
			await setBenchStatus(env.DB, bench.id, status, 'Reported by users.');
			expect((await fetchAs(null, key)).status).toBe(404);
			expect((await fetchAs(await makeUser(), key)).status).toBe(404);
			expect(await fetchAs(person, key)).toMatchObject({ status: 200, cache: 'private, no-store' });
			expect(await fetchAs(adminUser, key)).toMatchObject({ status: 200, cache: 'private, no-store' });
		}
	});

	it('limits a pending visit photo to the visitor and admins', async () => {
		const { person, key } = await visitPhoto({ ...CLEAN, isBench: false });
		expect((await fetchAs(null, key)).status).toBe(404);
		expect(await fetchAs(person, key)).toMatchObject({ status: 200, cache: 'private, no-store' });
		expect(await fetchAs(await makeUser({ role: 'admin' }), key)).toMatchObject({ status: 200, cache: 'private, no-store' });
	});

	it('stops serving a visit photo once no visit holds its key, even if the objects remain', async () => {
		const { key } = await visitPhoto();
		await markVisitPhotoRejected(env.DB, key, 'Removed by a moderator.', 'published');
		const res = await servePhoto(env.DB, env.PHOTOS, null, key, 'main');
		expect(res.status).toBe(404);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});
});

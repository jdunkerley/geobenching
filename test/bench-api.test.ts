import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { handleBenchDetail, handleMissing, handleVisit } from '../app/.server/bench-api';
import { setBenchStatus } from '../app/.server/benches';
import { CLEAN, FakeModerator } from '../app/.server/moderation/fake';
import { recordVisit } from '../app/.server/visits';
import { buildJpeg, makeBench, makeUser, missingCount, quietly, visitRow } from './helpers';

const ORIGIN = 'https://bench.test';

/** A database whose reads fail once a batch has committed: the write succeeds, then reading the bench back throws. */
function failingAfterWrite(db: D1Database): D1Database {
	let written = false;
	return new Proxy(db, {
		get(target, prop) {
			if (prop === 'batch') {
				return async (statements: D1PreparedStatement[]) => {
					const results = await target.batch(statements);
					written = true;
					return results;
				};
			}
			if (prop === 'prepare') {
				return (sql: string) => {
					if (written) throw new Error('D1 is unavailable');
					return target.prepare(sql);
				};
			}
			const value = Reflect.get(target, prop);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}
const deps = () => ({ db: env.DB, bucket: env.PHOTOS, moderator: new FakeModerator(CLEAN) });
const url = (benchId: string, tail = '') => `${ORIGIN}/api/benches/${benchId}${tail}`;

function request(method: string, target: string, init: { body?: BodyInit; origin?: string | null; headers?: Record<string, string> } = {}) {
	const headers = new Headers(init.headers);
	if (init.origin !== null) headers.set('origin', init.origin ?? ORIGIN);
	return new Request(target, { method, headers, body: init.body });
}

function photoForm(parts: { main?: boolean; thumb?: boolean } = { main: true, thumb: true }) {
	const form = new FormData();
	if (parts.main)
		form.set('main', new File([buildJpeg({ width: 1600, height: 1200 }) as Uint8Array<ArrayBuffer>], 'main.jpg', { type: 'image/jpeg' }));
	if (parts.thumb)
		form.set('thumb', new File([buildJpeg({ width: 400, height: 300 }) as Uint8Array<ArrayBuffer>], 'thumb.jpg', { type: 'image/jpeg' }));
	return form;
}

const json = async (res: Response) => (await res.json()) as Record<string, unknown> & { detail?: Record<string, unknown> | null };

describe('GET /api/benches/:id', () => {
	it('returns a published bench without caching, and 404 for anything else', async () => {
		const bench = await makeBench();
		const res = await handleBenchDetail(request('GET', url(bench.id), { origin: null }), bench.id, null, env.DB);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(await json(res)).toMatchObject({ id: bench.id, visitCount: 0, visits: [] });
		for (const status of ['pending', 'rejected', 'gone'] as const) {
			const other = await makeBench(status);
			const missing = await handleBenchDetail(request('GET', url(other.id), { origin: null }), other.id, null, env.DB);
			expect(missing.status).toBe(404);
			expect(missing.headers.get('cache-control')).toBe('private, no-store');
		}
	});

	it('shows a gone bench to admins', async () => {
		const bench = await makeBench('gone');
		const res = await handleBenchDetail(
			request('GET', url(bench.id), { origin: null }),
			bench.id,
			await makeUser({ role: 'admin' }),
			env.DB
		);
		expect(res.status).toBe(200);
		expect(await json(res)).toMatchObject({ status: 'gone' });
	});

	it('answers only GET and HEAD', async () => {
		const bench = await makeBench();
		const head = await handleBenchDetail(request('HEAD', url(bench.id), { origin: null }), bench.id, null, env.DB);
		expect(head.status).toBe(200);
		const res = await handleBenchDetail(request('POST', url(bench.id)), bench.id, null, env.DB);
		expect(res.status).toBe(405);
		expect(res.headers.get('allow')).toBe('GET, HEAD');
	});
});

describe('/api/benches/:id/visit', () => {
	it('refuses cross-site, signed-out and suspended callers before writing anything', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const suspended = await makeUser({ banned: true });
		const post = (origin?: string | null) => request('POST', url(bench.id, '/visit'), { origin, body: new FormData() });
		expect((await handleVisit(post('https://evil.test'), bench.id, user, deps())).status).toBe(403);
		expect((await handleVisit(post(null), bench.id, user, deps())).status).toBe(403);
		expect((await handleVisit(post(), bench.id, null, deps())).status).toBe(401);
		expect((await handleVisit(post(), bench.id, suspended, deps())).status).toBe(403);
		expect(await visitRow(bench.id, user.id)).toBeNull();
		expect(await visitRow(bench.id, suspended.id)).toBeNull();
	});

	it('answers only POST and DELETE', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		for (const method of ['GET', 'PUT', 'PATCH']) {
			const res = await handleVisit(request(method, url(bench.id, '/visit')), bench.id, user, deps());
			expect(res.status).toBe(405);
			expect(res.headers.get('allow')).toBe('POST, DELETE');
		}
	});

	it('records a visit without a photo and returns the updated bench', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: new FormData() }), bench.id, user, deps());
		expect(res.status).toBe(200);
		const body = await json(res);
		expect(body.photo).toBeNull();
		expect(body.detail).toMatchObject({ visitCount: 1, myVisit: { photoKey: null } });
	});

	it('reports a saved visit as saved even when reading the bench back fails', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await quietly(() =>
			handleVisit(request('POST', url(bench.id, '/visit'), { body: new FormData() }), bench.id, user, {
				...deps(),
				db: failingAfterWrite(env.DB)
			})
		);
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ photo: null, detail: null });
		expect(await visitRow(bench.id, user.id)).not.toBeNull();
	});

	it('records a visit with a photo', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: photoForm() }), bench.id, user, deps());
		expect(res.status).toBe(200);
		const body = await json(res);
		expect(body.photo).toMatchObject({ status: 'published' });
		expect(body.detail).toMatchObject({ myVisit: { photoStatus: 'published' } });
	});

	it('refuses one photo size without the other', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		for (const parts of [{ main: true }, { thumb: true }]) {
			const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: photoForm(parts) }), bench.id, user, deps());
			expect(res.status).toBe(400);
		}
		expect(await visitRow(bench.id, user.id)).toBeNull();
	});

	it('refuses a body over the cap even without a Content-Length', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const chunk = new Uint8Array(64 * 1024);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent > 2_100_000) return controller.close();
				sent += chunk.length;
				controller.enqueue(chunk);
			}
		});
		const req = request('POST', url(bench.id, '/visit'), { body, headers: { 'content-type': 'multipart/form-data; boundary=x' } });
		expect(req.headers.get('content-length')).toBeNull();
		const res = await handleVisit(req, bench.id, user, deps());
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ message: 'The upload is too large.' });
	});

	it('refuses a body that is not multipart and records nothing', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const req = request('POST', url(bench.id, '/visit'), {
			body: 'note=hello',
			headers: { 'content-type': 'application/x-www-form-urlencoded' }
		});
		const res = await handleVisit(req, bench.id, user, deps());
		expect(res.status).toBe(415);
		expect(await res.json()).toEqual({ message: 'Send the visit as multipart/form-data.' });
		expect(await visitRow(bench.id, user.id)).toBeNull();
	});

	it('refuses an oversized photo with the canonical message and records nothing', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const form = photoForm();
		form.set('main', new File([new Uint8Array(1_500_001)], 'main.jpg', { type: 'image/jpeg' }));
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: form }), bench.id, user, deps());
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ message: 'The photo is too large.' });
		expect(await visitRow(bench.id, user.id)).toBeNull();
	});

	it('refuses a signed-out caller before looking at an oversized body', async () => {
		const bench = await makeBench();
		let pulled = false;
		const body = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					pulled = true;
					controller.enqueue(new Uint8Array(3_000_000));
					controller.close();
				}
			},
			{ highWaterMark: 0 }
		);
		const req = request('POST', url(bench.id, '/visit'), {
			body,
			headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '3000000' }
		});
		const res = await handleVisit(req, bench.id, null, deps());
		expect(res.status).toBe(401);
		expect(pulled).toBe(false);
	});

	it('says 404 for a bench that is not published', async () => {
		const bench = await makeBench('pending');
		const user = await makeUser();
		const res = await handleVisit(request('POST', url(bench.id, '/visit'), { body: new FormData() }), bench.id, user, deps());
		expect(res.status).toBe(404);
		expect(await visitRow(bench.id, user.id)).toBeNull();
	});

	it('lets a suspended user remove their own visit, and answers 204 when there is nothing to remove', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		await recordVisit(env.DB, bench.id, user.id, Date.now());
		const suspended = { ...user, banned: true };
		const remove = (origin?: string | null) => request('DELETE', url(bench.id, '/visit'), { origin });
		expect((await handleVisit(remove(), bench.id, null, deps())).status).toBe(401);
		expect((await handleVisit(remove('https://evil.test'), bench.id, suspended, deps())).status).toBe(403);
		expect(await visitRow(bench.id, user.id)).not.toBeNull();
		expect((await handleVisit(remove(), bench.id, suspended, deps())).status).toBe(204);
		expect(await visitRow(bench.id, user.id)).toBeNull();
		expect((await handleVisit(remove(), bench.id, suspended, deps())).status).toBe(204);
	});
});

describe('/api/benches/:id/missing', () => {
	it('flags once, then reports already_flagged', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const post = () => request('POST', url(bench.id, '/missing'));
		const first = await handleMissing(post(), bench.id, user, env.DB);
		expect(first.status).toBe(200);
		expect(await json(first)).toMatchObject({ outcome: 'flagged', detail: { iFlaggedMissing: true, missingCount: 1 } });
		const again = await handleMissing(post(), bench.id, user, env.DB);
		expect(again.status).toBe(200);
		expect(await json(again)).toMatchObject({ outcome: 'already_flagged' });
	});

	it('reports a saved flag as saved even when reading the bench back fails', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const res = await quietly(() => handleMissing(request('POST', url(bench.id, '/missing')), bench.id, user, failingAfterWrite(env.DB)));
		expect(res.status).toBe(200);
		expect(await json(res)).toEqual({ outcome: 'flagged', detail: null });
		expect(await missingCount(bench.id)).toBe(1);
	});

	it('says 404 for an ineligible bench, even to someone who flagged it before it went', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		await handleMissing(request('POST', url(bench.id, '/missing')), bench.id, user, env.DB);
		await setBenchStatus(env.DB, bench.id, 'gone', null);
		expect((await handleMissing(request('POST', url(bench.id, '/missing')), bench.id, user, env.DB)).status).toBe(404);
		const pending = await makeBench('pending');
		expect((await handleMissing(request('POST', url(pending.id, '/missing')), pending.id, user, env.DB)).status).toBe(404);
	});

	it('refuses cross-site, signed-out and suspended callers, and other methods', async () => {
		const bench = await makeBench();
		const user = await makeUser();
		const target = url(bench.id, '/missing');
		expect((await handleMissing(request('POST', target, { origin: 'https://evil.test' }), bench.id, user, env.DB)).status).toBe(403);
		expect((await handleMissing(request('POST', target), bench.id, null, env.DB)).status).toBe(401);
		expect((await handleMissing(request('POST', target), bench.id, { ...user, banned: true }, env.DB)).status).toBe(403);
		const get = await handleMissing(request('GET', target), bench.id, user, env.DB);
		expect(get.status).toBe(405);
		expect(get.headers.get('allow')).toBe('POST');
	});
});

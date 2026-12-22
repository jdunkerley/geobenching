import { describe, expect, it } from 'vitest';
import { adminOnly, crossSiteDenial, methodNotAllowed, readFormCapped, signedIn } from '../app/.server/http';

const user = { id: 'u', displayName: 'U', role: 'user' as const, banned: false };

describe('request checks', () => {
	it('refuses cross-site and origin-less requests', () => {
		expect(crossSiteDenial(new Request('https://a.test/x', { method: 'POST', headers: { origin: 'https://a.test' } }))).toBeNull();
		expect(crossSiteDenial(new Request('https://a.test/x', { method: 'POST', headers: { origin: 'https://b.test' } }))?.status).toBe(403);
		expect(crossSiteDenial(new Request('https://a.test/x', { method: 'POST' }))?.status).toBe(403);
	});

	it('tells signed-out, suspended and non-admin callers apart', () => {
		expect(signedIn(null).denied?.status).toBe(401);
		expect(signedIn({ ...user, banned: true }).denied?.status).toBe(403);
		expect(signedIn({ ...user, banned: true }, { allowSuspended: true }).user?.id).toBe('u');
		expect(signedIn(user).user?.id).toBe('u');
		expect(adminOnly(null).denied?.status).toBe(401);
		expect(adminOnly(user).denied?.status).toBe(403);
		expect(adminOnly({ ...user, role: 'admin', banned: true }).denied?.status).toBe(403);
		expect(adminOnly({ ...user, role: 'admin' }).user?.role).toBe('admin');
	});

	it('lists the allowed methods on a 405', () => {
		const res = methodNotAllowed(['POST', 'DELETE']);
		expect(res.status).toBe(405);
		expect(res.headers.get('allow')).toBe('POST, DELETE');
	});

	it('reads a form, refuses one over the cap and one that cannot be parsed', async () => {
		const form = new FormData();
		form.set('a', 'b');
		const ok = await readFormCapped(new Request('https://a.test/x', { method: 'POST', body: form }));
		expect(ok instanceof FormData && ok.get('a')).toBe('b');

		const tooLarge = await readFormCapped(new Request('https://a.test/x', { method: 'POST', body: form }), 10);
		expect(tooLarge instanceof Response && tooLarge.status).toBe(400);

		const garbage = await readFormCapped(
			new Request('https://a.test/x', {
				method: 'POST',
				body: 'not a form',
				headers: { 'content-type': 'multipart/form-data; boundary=x' }
			})
		);
		expect(garbage instanceof Response && (await garbage.json())).toEqual({ message: 'The upload could not be read.' });
	});

	it('refuses a declared oversized body without reading its stream', async () => {
		let pulled = false;
		const body = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					pulled = true;
					controller.enqueue(new Uint8Array(100));
					controller.close();
				}
			},
			{ highWaterMark: 0 }
		);
		const request = new Request('https://a.test/x', {
			method: 'POST',
			body,
			headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '100' }
		});
		const res = await readFormCapped(request, 10);
		expect(res instanceof Response && (await res.json())).toEqual({ message: 'The upload is too large.' });
		expect(pulled).toBe(false);
	});
});

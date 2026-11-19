import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { SESSION_MS, createSession, invalidateSession, validateSession } from '../app/.server/auth/session';
import { makeUser } from './helpers';

describe('sessions', () => {
	it('creates a session that validates to the user', async () => {
		const user = await makeUser({ displayName: 'Ada' });
		const { token, expiresAt } = await createSession(env.DB, user.id, 1000);
		expect(expiresAt).toBe(1000 + SESSION_MS);
		expect(await validateSession(env.DB, token, 2000)).toEqual(user);
	});

	it('stores only a hash of the token', async () => {
		const user = await makeUser();
		const { token } = await createSession(env.DB, user.id);
		const row = await env.DB.prepare('SELECT id_hash FROM sessions WHERE user_id = ?').bind(user.id).first<{ id_hash: string }>();
		expect(row!.id_hash).not.toBe(token);
		expect(row!.id_hash).toMatch(/^[0-9a-f]{64}$/);
	});

	it('rejects an expired session and deletes it', async () => {
		const user = await makeUser();
		const { token } = await createSession(env.DB, user.id, 1000);
		expect(await validateSession(env.DB, token, 1000 + SESSION_MS + 1)).toBeNull();
		const row = await env.DB.prepare('SELECT 1 FROM sessions WHERE user_id = ?').bind(user.id).first();
		expect(row).toBeNull();
	});

	it('rejects an unknown token', async () => {
		expect(await validateSession(env.DB, 'nope')).toBeNull();
	});

	it('invalidates a session', async () => {
		const user = await makeUser();
		const { token } = await createSession(env.DB, user.id);
		await invalidateSession(env.DB, token);
		expect(await validateSession(env.DB, token)).toBeNull();
	});
});

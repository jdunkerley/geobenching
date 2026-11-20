import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { setDisplayName, upsertGoogleUser } from '../app/.server/auth/users';

describe('users', () => {
	it('creates a user on first sign-in and reuses it afterwards', async () => {
		const sub = `g-${crypto.randomUUID()}`;
		const first = await upsertGoogleUser(env.DB, sub, 'Grace');
		expect(first.created).toBe(true);
		expect(first.user).toMatchObject({ displayName: 'Grace', role: 'user', banned: false });

		const second = await upsertGoogleUser(env.DB, sub, 'Different Name');
		expect(second.created).toBe(false);
		expect(second.user).toEqual(first.user);
	});

	it('falls back to a default name when Google gives none', async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, '   ');
		expect(user.displayName).toBe('Bencher');
	});

	it('validates display names', async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Old');
		expect(await setDisplayName(env.DB, user.id, '  New Name  ')).toEqual({ ok: true });
		const row = await env.DB.prepare('SELECT display_name FROM users WHERE id = ?').bind(user.id).first<{ display_name: string }>();
		expect(row!.display_name).toBe('New Name');
		expect((await setDisplayName(env.DB, user.id, '')).ok).toBe(false);
		expect((await setDisplayName(env.DB, user.id, 'x'.repeat(41))).ok).toBe(false);
	});
});

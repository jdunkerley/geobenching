import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { setDisplayName, upsertGoogleUser } from '../app/.server/auth/users';
import { FakeTextChecker } from '../app/.server/moderation/fake';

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
		expect(await setDisplayName(env.DB, new FakeTextChecker(), user.id, '  New Name  ')).toEqual({ ok: true });
		const row = await env.DB.prepare('SELECT display_name FROM users WHERE id = ?').bind(user.id).first<{ display_name: string }>();
		expect(row!.display_name).toBe('New Name');
		expect((await setDisplayName(env.DB, new FakeTextChecker(), user.id, '')).ok).toBe(false);
		expect((await setDisplayName(env.DB, new FakeTextChecker(), user.id, 'x'.repeat(41))).ok).toBe(false);
	});

	it('refuses an offensive display name or one with contact details, and keeps the old name', async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Old');
		const refused = [
			await setDisplayName(env.DB, new FakeTextChecker(), user.id, 'Shithead'),
			await setDisplayName(env.DB, new FakeTextChecker({ offensive: true, contactDetails: false }), user.id, 'Bench Idiot'),
			await setDisplayName(env.DB, new FakeTextChecker(), user.id, 'benchpics.com'),
			await setDisplayName(env.DB, new FakeTextChecker({ offensive: false, contactDetails: true }), user.id, '12 Acacia Ave')
		];
		expect(refused.map((r) => r.ok)).toEqual([false, false, false, false]);
		const row = await env.DB.prepare('SELECT display_name FROM users WHERE id = ?').bind(user.id).first<{ display_name: string }>();
		expect(row!.display_name).toBe('Old');
	});

	it('saves a name that passes the fixed rules when the AI check is down', async () => {
		const { user } = await upsertGoogleUser(env.DB, `g-${crypto.randomUUID()}`, 'Old');
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			expect(await setDisplayName(env.DB, new FakeTextChecker(new Error('AI down')), user.id, 'Bench Fan')).toEqual({ ok: true });
			expect((await setDisplayName(env.DB, new FakeTextChecker(new Error('AI down')), user.id, 'Twat')).ok).toBe(false);
		} finally {
			spy.mockRestore();
		}
	});
});

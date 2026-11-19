import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { makeUser } from './helpers';

it('has the migrated tables and enforces foreign keys', async () => {
	const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
	const names = tables.results.map((r) => r.name);
	expect(names).toEqual(expect.arrayContaining(['users', 'sessions', 'benches', 'reports', 'uploads', 'banned_subjects']));

	const user = await makeUser();
	await env.DB.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)')
		.bind(`h-${user.id}`, user.id, 1)
		.run();
	await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
	const left = await env.DB.prepare('SELECT 1 FROM sessions WHERE user_id = ?').bind(user.id).first();
	expect(left).toBeNull();
});

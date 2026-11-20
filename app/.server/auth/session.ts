import type { Role, User } from '../types';

export const SESSION_COOKIE = 'session';
export const SESSION_MS = 30 * 86_400_000;

function generateToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}

async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createSession(
	db: D1Database,
	userId: string,
	now: number = Date.now()
): Promise<{ token: string; expiresAt: number }> {
	const token = generateToken();
	const expiresAt = now + SESSION_MS;
	await db
		.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)')
		.bind(await hashToken(token), userId, expiresAt)
		.run();
	return { token, expiresAt };
}

export async function validateSession(db: D1Database, token: string, now: number = Date.now()): Promise<User | null> {
	const idHash = await hashToken(token);
	const row = await db
		.prepare(
			`SELECT u.id, u.display_name, u.role, u.banned, s.expires_at
			 FROM sessions s JOIN users u ON u.id = s.user_id
			 WHERE s.id_hash = ?`
		)
		.bind(idHash)
		.first<{ id: string; display_name: string; role: Role; banned: number; expires_at: number }>();
	if (!row) return null;
	if (row.expires_at <= now) {
		await db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(idHash).run();
		return null;
	}
	return { id: row.id, displayName: row.display_name, role: row.role, banned: row.banned === 1 };
}

export async function invalidateSession(db: D1Database, token: string): Promise<void> {
	await db
		.prepare('DELETE FROM sessions WHERE id_hash = ?')
		.bind(await hashToken(token))
		.run();
}

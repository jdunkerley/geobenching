import { subjectKeyFor } from '../subject';
import type { Role, User } from '../types';

type Row = { id: string; display_name: string; role: Role; banned: number };
const toUser = (r: Row): User => ({ id: r.id, displayName: r.display_name, role: r.role, banned: r.banned === 1 });

export async function upsertGoogleUser(
	db: D1Database,
	googleSub: string,
	defaultName: string,
	now: number = Date.now()
): Promise<{ user: User; created: boolean }> {
	const select = 'SELECT id, display_name, role, banned FROM users WHERE google_sub = ?';
	const existing = await db.prepare(select).bind(googleSub).first<Row>();
	if (existing) return { user: toUser(existing), created: false };

	const name = defaultName.trim().slice(0, 40) || 'Bencher';
	const banned = await db
		.prepare('SELECT 1 AS hit FROM banned_subjects WHERE subject_key = ?')
		.bind(await subjectKeyFor(googleSub))
		.first();
	await db
		.prepare('INSERT INTO users (id, google_sub, display_name, banned, created_at) VALUES (?, ?, ?, ?, ?)')
		.bind(crypto.randomUUID(), googleSub, name, banned ? 1 : 0, now)
		.run();
	const created = await db.prepare(select).bind(googleSub).first<Row>();
	if (!created) throw new Error('User row missing after insert');
	return { user: toUser(created), created: true };
}

export async function setDisplayName(db: D1Database, userId: string, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
	const trimmed = name.trim();
	if (trimmed.length < 1 || trimmed.length > 40) {
		return { ok: false, error: 'Display name must be between 1 and 40 characters.' };
	}
	await db.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(trimmed, userId).run();
	return { ok: true };
}

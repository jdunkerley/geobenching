import { subjectKeyOfUser } from './subject';

export const UPLOADS_PER_DAY = 20;
const WINDOW_MS = 86_400_000;

/** Counts the `uploads` rows of the user's subject key, so deleting a bench or the account does not free a slot. */
export async function checkUploadLimit(
	db: D1Database,
	userId: string,
	now: number
): Promise<{ ok: true } | { ok: false; resetAt: number }> {
	const key = await subjectKeyOfUser(db, userId);
	if (!key) return { ok: true };
	const row = await db
		.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM uploads WHERE subject_key = ? AND created_at > ?')
		.bind(key, now - WINDOW_MS)
		.first<{ n: number; oldest: number | null }>();
	if (!row || row.n < UPLOADS_PER_DAY || row.oldest === null) return { ok: true };
	return { ok: false, resetAt: row.oldest + WINDOW_MS };
}

export async function recordUpload(db: D1Database, userId: string, now: number): Promise<void> {
	const key = await subjectKeyOfUser(db, userId);
	if (!key) return;
	await db.batch([
		db.prepare('INSERT INTO uploads (id, subject_key, created_at) VALUES (?, ?, ?)').bind(crypto.randomUUID(), key, now),
		db.prepare('DELETE FROM uploads WHERE subject_key = ? AND created_at <= ?').bind(key, now - WINDOW_MS)
	]);
}

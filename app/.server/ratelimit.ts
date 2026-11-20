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

/**
 * Takes one of the user's daily upload slots, or reports when the next one frees up.
 * The check and the insert are a single statement, so parallel uploads cannot share the last slot.
 * Also prunes every subject's rows older than the window, so no hash is kept past 24 hours of activity.
 */
export async function reserveUpload(
	db: D1Database,
	userId: string,
	now: number
): Promise<{ ok: true; id: string | null } | { ok: false; resetAt: number }> {
	const key = await subjectKeyOfUser(db, userId);
	if (!key) return { ok: true, id: null };
	const id = crypto.randomUUID();
	const cutoff = now - WINDOW_MS;
	const [, insert, count] = await db.batch<{ oldest: number | null }>([
		db.prepare('DELETE FROM uploads WHERE created_at <= ?').bind(cutoff),
		db
			.prepare(
				`INSERT INTO uploads (id, subject_key, created_at)
				 SELECT ?1, ?2, ?3
				 WHERE (SELECT COUNT(*) FROM uploads WHERE subject_key = ?2 AND created_at > ?4) < ?5`
			)
			.bind(id, key, now, cutoff, UPLOADS_PER_DAY),
		db.prepare('SELECT MIN(created_at) AS oldest FROM uploads WHERE subject_key = ? AND created_at > ?').bind(key, cutoff)
	]);
	if (insert.meta.changes > 0) return { ok: true, id };
	return { ok: false, resetAt: (count.results[0]?.oldest ?? now) + WINDOW_MS };
}

/** Gives a slot back when the upload failed before a bench was created. */
export async function releaseUpload(db: D1Database, id: string | null): Promise<void> {
	if (id) await db.prepare('DELETE FROM uploads WHERE id = ?').bind(id).run();
}

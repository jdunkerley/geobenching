import { subjectKeyOfUser } from './subject';

export const UPLOADS_PER_DAY = 20;
const WINDOW_MS = 86_400_000;

/**
 * Takes one of the user's daily upload slots, or reports when the next one frees up.
 * Slots are counted per subject key, so deleting a bench or the account does not free one.
 * The check and the insert are a single statement, so parallel uploads cannot share the last slot.
 * The owner must still exist when the slot is taken, so an account deleted mid-request gets no slot.
 * Also prunes every subject's rows older than the window, so no hash is kept past 24 hours of activity.
 */
export async function reserveUpload(
	db: D1Database,
	userId: string,
	now: number
): Promise<{ ok: true; id: string } | { ok: false; reason: 'limit'; resetAt: number } | { ok: false; reason: 'no_owner' }> {
	const key = await subjectKeyOfUser(db, userId);
	if (!key) return { ok: false, reason: 'no_owner' };
	const id = crypto.randomUUID();
	const cutoff = now - WINDOW_MS;
	const [, insert, count, owner] = await db.batch<{ oldest?: number | null; present?: number }>([
		db.prepare('DELETE FROM uploads WHERE created_at <= ?').bind(cutoff),
		db
			.prepare(
				`INSERT INTO uploads (id, subject_key, created_at)
				 SELECT ?1, ?2, ?3
				 WHERE (SELECT COUNT(*) FROM uploads WHERE subject_key = ?2 AND created_at > ?4) < ?5
				   AND EXISTS (SELECT 1 FROM users WHERE id = ?6)`
			)
			.bind(id, key, now, cutoff, UPLOADS_PER_DAY, userId),
		db.prepare('SELECT MIN(created_at) AS oldest FROM uploads WHERE subject_key = ? AND created_at > ?').bind(key, cutoff),
		db.prepare('SELECT EXISTS (SELECT 1 FROM users WHERE id = ?) AS present').bind(userId)
	]);
	if (insert.meta.changes > 0) return { ok: true, id };
	if (!owner.results[0]?.present) return { ok: false, reason: 'no_owner' };
	return { ok: false, reason: 'limit', resetAt: (count.results[0]?.oldest ?? now) + WINDOW_MS };
}

/** Gives a slot back when the upload failed before a bench was created. */
export async function releaseUpload(db: D1Database, id: string): Promise<void> {
	await db.prepare('DELETE FROM uploads WHERE id = ?').bind(id).run();
}

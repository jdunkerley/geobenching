export const UPLOADS_PER_DAY = 20;
const WINDOW_MS = 86_400_000;

export async function checkUploadLimit(
	db: D1Database,
	userId: string,
	now: number
): Promise<{ ok: true } | { ok: false; resetAt: number }> {
	const row = await db
		.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM benches WHERE user_id = ? AND created_at > ?')
		.bind(userId, now - WINDOW_MS)
		.first<{ n: number; oldest: number | null }>();
	if (!row || row.n < UPLOADS_PER_DAY || row.oldest === null) return { ok: true };
	return { ok: false, resetAt: row.oldest + WINDOW_MS };
}

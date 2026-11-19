import { getBench } from './benches';
import type { User } from './types';

export const REPORT_THRESHOLD = 2;

export async function reportBench(
	db: D1Database,
	benchId: string,
	user: User,
	reason: string,
	now: number = Date.now()
): Promise<'reported' | 'already_reported' | 'not_found' | 'invalid_reason'> {
	const trimmed = reason.trim();
	if (trimmed.length < 1 || trimmed.length > 280) return 'invalid_reason';
	const bench = await getBench(db, benchId);
	if (!bench || bench.status !== 'published') return 'not_found';

	const insert = await db
		.prepare('INSERT OR IGNORE INTO reports (id, bench_id, user_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
		.bind(crypto.randomUUID(), benchId, user.id, trimmed, now)
		.run();
	if (insert.meta.changes === 0) return 'already_reported';

	const takeDown = (reason: string) =>
		db
			.prepare("UPDATE benches SET status = 'pending', moderation_reason = ? WHERE id = ? AND status = 'published'")
			.bind(reason, benchId)
			.run();

	// An admin's report is the takedown route for a published bench: it goes back to the queue at once.
	if (user.role === 'admin') {
		await takeDown('Taken down by an admin.');
		return 'reported';
	}
	const count = await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE bench_id = ?').bind(benchId).first<{ n: number }>();
	if ((count?.n ?? 0) >= REPORT_THRESHOLD) await takeDown('Reported by users.');
	return 'reported';
}

export interface QueueItem {
	id: string;
	photoKey: string;
	note: string | null;
	moderationReason: string | null;
	ownerId: string;
	ownerName: string;
	reportReasons: string[];
}

export async function listQueue(db: D1Database): Promise<QueueItem[]> {
	const benches = await db
		.prepare(
			`SELECT b.id, b.photo_key, b.note, b.moderation_reason, b.user_id, u.display_name
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'pending' ORDER BY b.created_at ASC`
		)
		.all<{ id: string; photo_key: string; note: string | null; moderation_reason: string | null; user_id: string; display_name: string }>();
	const reports = await db
		.prepare(
			`SELECT r.bench_id, r.reason FROM reports r JOIN benches b ON b.id = r.bench_id WHERE b.status = 'pending'`
		)
		.all<{ bench_id: string; reason: string }>();
	return benches.results.map((b) => ({
		id: b.id,
		photoKey: b.photo_key,
		note: b.note,
		moderationReason: b.moderation_reason,
		ownerId: b.user_id,
		ownerName: b.display_name,
		reportReasons: reports.results.filter((r) => r.bench_id === b.id).map((r) => r.reason)
	}));
}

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
	if (bench?.status !== 'published') return 'not_found';

	// The report and the takedown are one transaction, and the takedown's conditions are evaluated inside it:
	// the bench must still be published, this report must have been stored, and the threshold is counted
	// from the reports that exist now. A slow request cannot act on a count an approval has since cleared.
	const reportId = crypto.randomUUID();
	const isAdmin = user.role === 'admin';
	const [insert] = await db.batch([
		db
			.prepare(
				`INSERT OR IGNORE INTO reports (id, bench_id, user_id, reason, created_at)
				 SELECT ?1, ?2, ?3, ?4, ?5
				 WHERE EXISTS (SELECT 1 FROM benches WHERE id = ?2 AND status = 'published')`
			)
			.bind(reportId, benchId, user.id, trimmed, now),
		// An admin's report is the takedown route for a published bench: it goes back to the queue at once.
		db
			.prepare(
				`UPDATE benches SET status = 'pending', moderation_reason = ?1
				 WHERE id = ?2 AND status = 'published'
				   AND EXISTS (SELECT 1 FROM reports WHERE id = ?3)
				   AND (?4 = 1 OR (SELECT COUNT(*) FROM reports WHERE bench_id = ?2) >= ?5)`
			)
			.bind(isAdmin ? 'Taken down by an admin.' : 'Reported by users.', benchId, reportId, isAdmin ? 1 : 0, REPORT_THRESHOLD)
	]);
	if (insert.meta.changes > 0) return 'reported';

	const mine = await db.prepare('SELECT 1 AS hit FROM reports WHERE bench_id = ? AND user_id = ?').bind(benchId, user.id).first();
	return mine ? 'already_reported' : 'not_found';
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
		.prepare(`SELECT r.bench_id, r.reason FROM reports r JOIN benches b ON b.id = r.bench_id WHERE b.status = 'pending'`)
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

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
				`UPDATE benches SET status = 'pending', moderation_reason = ?1, queue_token = ?3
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

/**
 * Identifies one stay in the review queue: a token that is renewed on every takedown, the reason it is held,
 * how many reports it has and when the newest arrived. An approval made from a page loaded during an earlier
 * stay, or before new reports arrived, no longer matches. Written for a `benches` row aliased as `b`.
 */
export const QUEUE_REVISION = `COALESCE(b.queue_token, '') || '|' || COALESCE(b.moderation_reason, '') || '|' ||
	(SELECT COUNT(*) FROM reports r WHERE r.bench_id = b.id) || '|' ||
	COALESCE((SELECT MAX(r.created_at) FROM reports r WHERE r.bench_id = b.id), 0)`;

/** The current queue revision of one bench, or an empty string if it does not exist. */
export async function queueRevision(db: D1Database, benchId: string): Promise<string> {
	const row = await db
		.prepare(`SELECT ${QUEUE_REVISION} AS revision FROM benches b WHERE b.id = ?`)
		.bind(benchId)
		.first<{ revision: string }>();
	return row?.revision ?? '';
}

export interface QueueItem {
	id: string;
	revision: string;
	photoKey: string;
	note: string | null;
	moderationReason: string | null;
	ownerId: string;
	ownerName: string;
	reportReasons: string[];
}

export async function listQueue(db: D1Database): Promise<QueueItem[]> {
	type Card = {
		id: string;
		photo_key: string;
		note: string | null;
		moderation_reason: string | null;
		user_id: string;
		display_name: string;
		revision: string;
	};
	type Reason = { bench_id: string; reason: string };
	// One transaction, so each card's revision and the report reasons shown with it describe the same moment.
	const [benches, reports] = (await db.batch([
		db.prepare(
			`SELECT b.id, b.photo_key, b.note, b.moderation_reason, b.user_id, u.display_name, ${QUEUE_REVISION} AS revision
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'pending' ORDER BY b.created_at ASC`
		),
		db.prepare(`SELECT r.bench_id, r.reason FROM reports r JOIN benches b ON b.id = r.bench_id WHERE b.status = 'pending'`)
	])) as [D1Result<Card>, D1Result<Reason>];
	return benches.results.map((b) => ({
		id: b.id,
		revision: b.revision,
		photoKey: b.photo_key,
		note: b.note,
		moderationReason: b.moderation_reason,
		ownerId: b.user_id,
		ownerName: b.display_name,
		reportReasons: reports.results.filter((r) => r.bench_id === b.id).map((r) => r.reason)
	}));
}

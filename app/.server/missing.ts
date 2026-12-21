import { ELIGIBLE, monthOf } from './visits';

/** Flags from this many different users mark a bench "May be missing". */
export const MISSING_THRESHOLD = 2;

const COUNT = '(SELECT COUNT(*) FROM missing_reports m WHERE m.bench_id = b.id)';

/**
 * The bench's flag ids in order, joined. Flag ids are random per flag, so the revision changes whenever flags are
 * cleared and raised again, even with the same count and times. Written for a `benches` row aliased as `b`.
 */
export const MISSING_REVISION = `COALESCE((SELECT group_concat(id, ',') FROM (SELECT id FROM missing_reports WHERE bench_id = b.id ORDER BY id)), '')`;

/** What an admin's missing-flag action requires: still published, still at the threshold, unchanged since the page loaded. */
const STILL_AS_SEEN = `b.status = 'published' AND ${COUNT} >= ?3 AND ${MISSING_REVISION} = ?2`;

/**
 * Records one user's flag. The eligibility check is part of the insert, and whether this user already holds a
 * flag is read in the same transaction, so a flag on a bench that has since gone is reported as not found.
 */
export async function flagMissing(
	db: D1Database,
	benchId: string,
	userId: string,
	now: number = Date.now()
): Promise<'flagged' | 'already_flagged' | 'not_found'> {
	const [insert, mine] = await db.batch<{ hit: number }>([
		db
			.prepare(`INSERT OR IGNORE INTO missing_reports (id, bench_id, user_id, created_at) SELECT ?3, ?1, ?2, ?4 WHERE ${ELIGIBLE}`)
			.bind(benchId, userId, crypto.randomUUID(), now),
		db.prepare(`SELECT 1 AS hit FROM missing_reports WHERE bench_id = ?1 AND user_id = ?2 AND ${ELIGIBLE}`).bind(benchId, userId)
	]);
	if (insert.meta.changes > 0) return 'flagged';
	return mine.results.length > 0 ? 'already_flagged' : 'not_found';
}

/** The current missing revision of one bench, or an empty string. */
export async function missingRevision(db: D1Database, benchId: string): Promise<string> {
	const row = await db
		.prepare(`SELECT ${MISSING_REVISION} AS revision FROM benches b WHERE b.id = ?`)
		.bind(benchId)
		.first<{ revision: string }>();
	return row?.revision ?? '';
}

/**
 * "Mark as gone": the bench leaves the map and its flags go, in one transaction, only as the admin saw it. The bench
 * is claimed first with a marker unique to this call; the delete and the status change only act on a bench holding
 * that marker, so a bench that was already gone or has changed keeps its flags, whatever reason it held before.
 * The marker never outlives the batch: the status change clears it.
 */
export async function markGone(db: D1Database, benchId: string, revision: string): Promise<boolean> {
	const marker = `marking-gone:${crypto.randomUUID()}`;
	const claimed = "status = 'published' AND moderation_reason = ?2";
	const results = await db.batch([
		db
			.prepare(`UPDATE benches AS b SET moderation_reason = ?4 WHERE b.id = ?1 AND ${STILL_AS_SEEN}`)
			.bind(benchId, revision, MISSING_THRESHOLD, marker),
		db
			.prepare(`DELETE FROM missing_reports WHERE bench_id = ?1 AND EXISTS (SELECT 1 FROM benches WHERE id = ?1 AND ${claimed})`)
			.bind(benchId, marker),
		db.prepare(`UPDATE benches SET status = 'gone', moderation_reason = NULL WHERE id = ?1 AND ${claimed}`).bind(benchId, marker)
	]);
	return results[2].meta.changes > 0;
}

/** "Clear flag": deletes the flags the admin saw, and nothing if they have changed since. */
export async function clearMissingFlags(db: D1Database, benchId: string, revision: string): Promise<boolean> {
	const removal = await db
		.prepare(`DELETE FROM missing_reports WHERE bench_id = ?1 AND EXISTS (SELECT 1 FROM benches b WHERE b.id = ?1 AND ${STILL_AS_SEEN})`)
		.bind(benchId, revision, MISSING_THRESHOLD)
		.run();
	return removal.meta.changes > 0;
}

export interface FlaggedBench {
	benchId: string;
	revision: string;
	photoKey: string;
	note: string | null;
	reportCount: number;
	lastVisited: string | null;
}

/** Published benches at or over the threshold. One statement, so each revision matches the evidence shown with it. */
export async function listFlaggedBenches(db: D1Database): Promise<FlaggedBench[]> {
	const { results } = await db
		.prepare(
			`SELECT b.id, b.photo_key, b.note, ${COUNT} AS report_count, ${MISSING_REVISION} AS revision,
			        (SELECT MAX(v.visited_at) FROM visits v WHERE v.bench_id = b.id) AS last_visited_at
			 FROM benches b
			 WHERE b.status = 'published' AND ${COUNT} >= ?1
			 ORDER BY b.created_at ASC`
		)
		.bind(MISSING_THRESHOLD)
		.all<{ id: string; photo_key: string; note: string | null; report_count: number; revision: string; last_visited_at: number | null }>();
	return results.map((r) => ({
		benchId: r.id,
		revision: r.revision,
		photoKey: r.photo_key,
		note: r.note,
		reportCount: r.report_count,
		lastVisited: r.last_visited_at === null ? null : monthOf(r.last_visited_at)
	}));
}

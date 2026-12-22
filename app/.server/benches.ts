import { MISSING_THRESHOLD } from './missing';
import type { Bench, BenchStatus, ModerationStatus, User, VisitPhotoStatus } from './types';
import { monthOf, VISIT_LIST_LIMIT } from './visits';

export interface NewBench {
	id: string;
	userId: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	now: number;
}

export interface Box {
	w: number;
	s: number;
	e: number;
	n: number;
}

/** What visits and flags add to a bench on the map. */
export interface BenchCounts {
	visitCount: number;
	/** `YYYY-MM` of the latest visit, or null. */
	lastVisited: string | null;
	missing: boolean;
}

export interface PublicBench extends BenchCounts {
	id: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	displayName: string;
	added: string;
}

export interface PublicVisit {
	displayName: string;
	month: string;
	/** Only when the visit photo is published. */
	photoKey: string | null;
}

/** The caller's own visit: their own photo, whatever its state, and their own moderation reason. */
export interface MyVisit {
	month: string;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

export interface BenchDetail extends BenchCounts {
	id: string;
	status: 'published' | 'gone';
	note: string | null;
	displayName: string;
	added: string;
	photoKey: string;
	missingCount: number;
	visits: PublicVisit[];
	/** Only for a signed-in caller. */
	myVisit?: MyVisit | null;
	/** Only for a signed-in caller. */
	iFlaggedMissing?: boolean;
}

/** Visit and missing counts for a `benches` row aliased as `b`. At this scale they are counted on read. */
const COUNTS = `(SELECT COUNT(*) FROM visits v WHERE v.bench_id = b.id) AS visit_count,
	(SELECT MAX(v.visited_at) FROM visits v WHERE v.bench_id = b.id) AS last_visited_at,
	(SELECT COUNT(*) FROM missing_reports m WHERE m.bench_id = b.id) AS missing_count`;
type CountRow = { visit_count: number; last_visited_at: number | null; missing_count: number };

const toCounts = (r: CountRow): BenchCounts => ({
	visitCount: r.visit_count,
	lastVisited: r.last_visited_at === null ? null : monthOf(r.last_visited_at),
	missing: r.missing_count >= MISSING_THRESHOLD
});

type Row = {
	id: string;
	user_id: string;
	lat: number;
	lng: number;
	note: string | null;
	photo_key: string;
	status: BenchStatus;
	moderation_reason: string | null;
	created_at: number;
};

const COLUMNS = 'id, user_id, lat, lng, note, photo_key, status, moderation_reason, created_at';

const toBench = (r: Row): Bench => ({
	id: r.id,
	userId: r.user_id,
	lat: r.lat,
	lng: r.lng,
	note: r.note,
	photoKey: r.photo_key,
	status: r.status,
	moderationReason: r.moderation_reason,
	createdAt: r.created_at
});

/**
 * Inserts a pending bench, but only while its owner exists and is not suspended. The check is part of the
 * insert, so an upload that was already in flight when the owner was banned cannot add a bench afterwards.
 */
export async function insertBench(db: D1Database, b: NewBench): Promise<boolean> {
	const insert = await db
		.prepare(
			`INSERT INTO benches (id, user_id, lat, lng, note, photo_key, status, created_at)
			 SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7
			 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2 AND banned = 0)`
		)
		.bind(b.id, b.userId, b.lat, b.lng, b.note, b.photoKey, b.now)
		.run();
	return insert.meta.changes > 0;
}

export async function setBenchStatus(db: D1Database, id: string, status: BenchStatus, reason: string | null): Promise<void> {
	await db.prepare('UPDATE benches SET status = ?, moderation_reason = ? WHERE id = ?').bind(status, reason, id).run();
}

/**
 * Records the automated check's result, but only on a bench nobody has decided yet (still pending, no reason).
 * Returns false when an admin, a ban or the owner got there first, so a slow check never overrides them.
 */
export async function applyModeration(db: D1Database, id: string, status: ModerationStatus, reason: string | null): Promise<boolean> {
	const update = await db
		.prepare("UPDATE benches SET status = ?, moderation_reason = ? WHERE id = ? AND status = 'pending' AND moderation_reason IS NULL")
		.bind(status, reason, id)
		.run();
	return update.meta.changes > 0;
}

export async function getBench(db: D1Database, id: string): Promise<Bench | null> {
	const row = await db.prepare(`SELECT ${COLUMNS} FROM benches WHERE id = ?`).bind(id).first<Row>();
	return row ? toBench(row) : null;
}

export async function getBenchByPhotoKey(db: D1Database, photoKey: string): Promise<Bench | null> {
	const row = await db.prepare(`SELECT ${COLUMNS} FROM benches WHERE photo_key = ?`).bind(photoKey).first<Row>();
	return row ? toBench(row) : null;
}

export async function listPublishedInBox(db: D1Database, box: Box, limit = 2000): Promise<PublicBench[]> {
	const lngClause = box.w <= box.e ? 'b.lng BETWEEN ?3 AND ?4' : '(b.lng >= ?3 OR b.lng <= ?4)';
	const { results } = await db
		.prepare(
			`SELECT b.id, b.lat, b.lng, b.note, b.photo_key, b.created_at, u.display_name, ${COUNTS}
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'published' AND b.lat BETWEEN ?1 AND ?2 AND ${lngClause}
			 LIMIT ?5`
		)
		.bind(box.s, box.n, box.w, box.e, limit)
		.all<
			CountRow & { id: string; lat: number; lng: number; note: string | null; photo_key: string; created_at: number; display_name: string }
		>();
	return results.map((r) => ({
		id: r.id,
		lat: r.lat,
		lng: r.lng,
		note: r.note,
		photoKey: r.photo_key,
		displayName: r.display_name,
		added: monthOf(r.created_at),
		...toCounts(r)
	}));
}

export async function listByUser(db: D1Database, userId: string): Promise<Bench[]> {
	const { results } = await db.prepare(`SELECT ${COLUMNS} FROM benches WHERE user_id = ? ORDER BY created_at DESC`).bind(userId).all<Row>();
	return results.map(toBench);
}

export async function deleteBenchRow(db: D1Database, id: string): Promise<void> {
	await db.prepare('DELETE FROM benches WHERE id = ?').bind(id).run();
}

/**
 * The drawer's view of one bench, read in one transaction. Public callers get published benches and the 20 most
 * recent visits; admins also get gone benches and every visit. Never includes user ids or exact times.
 */
export async function getBenchDetail(
	db: D1Database,
	benchId: string,
	viewer: Pick<User, 'id' | 'role'> | null
): Promise<BenchDetail | null> {
	const isAdmin = viewer?.role === 'admin';
	const viewerId = viewer?.id ?? '';
	type BenchRow = CountRow & {
		id: string;
		status: 'published' | 'gone';
		note: string | null;
		photo_key: string;
		created_at: number;
		display_name: string;
	};
	type VisitRow = { display_name: string; visited_at: number; photo_key: string | null };
	type MineRow = { visited_at: number; photo_key: string | null; photo_status: VisitPhotoStatus | null; moderation_reason: string | null };
	const [bench, visits, mine, flag] = (await db.batch([
		db
			.prepare(
				`SELECT b.id, b.status, b.note, b.photo_key, b.created_at, u.display_name, ${COUNTS}
				 FROM benches b JOIN users u ON u.id = b.user_id
				 WHERE b.id = ?1 AND (b.status = 'published' OR (?2 = 1 AND b.status = 'gone'))`
			)
			.bind(benchId, isAdmin ? 1 : 0),
		db
			.prepare(
				`SELECT u.display_name, v.visited_at, CASE WHEN v.photo_status = 'published' THEN v.photo_key END AS photo_key
				 FROM visits v JOIN users u ON u.id = v.user_id
				 WHERE v.bench_id = ?1 ORDER BY v.visited_at DESC, v.user_id LIMIT ?2`
			)
			.bind(benchId, isAdmin ? -1 : VISIT_LIST_LIMIT),
		db
			.prepare('SELECT visited_at, photo_key, photo_status, moderation_reason FROM visits WHERE bench_id = ? AND user_id = ?')
			.bind(benchId, viewerId),
		db.prepare('SELECT 1 AS hit FROM missing_reports WHERE bench_id = ? AND user_id = ?').bind(benchId, viewerId)
	])) as [D1Result<BenchRow>, D1Result<VisitRow>, D1Result<MineRow>, D1Result<{ hit: number }>];
	const row = bench.results[0];
	if (!row) return null;
	const detail: BenchDetail = {
		id: row.id,
		status: row.status,
		note: row.note,
		displayName: row.display_name,
		added: monthOf(row.created_at),
		photoKey: row.photo_key,
		missingCount: row.missing_count,
		...toCounts(row),
		visits: visits.results.map((v) => ({ displayName: v.display_name, month: monthOf(v.visited_at), photoKey: v.photo_key }))
	};
	if (viewer) {
		const own = mine.results[0];
		detail.myVisit = own
			? { month: monthOf(own.visited_at), photoKey: own.photo_key, photoStatus: own.photo_status, moderationReason: own.moderation_reason }
			: null;
		detail.iFlaggedMissing = flag.results.length > 0;
	}
	return detail;
}

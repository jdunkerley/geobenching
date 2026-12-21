import type { Bench, BenchStatus, ModerationStatus } from './types';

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

export interface PublicBench {
	id: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	displayName: string;
	added: string;
}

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
			`SELECT b.id, b.lat, b.lng, b.note, b.photo_key, b.created_at, u.display_name
			 FROM benches b JOIN users u ON u.id = b.user_id
			 WHERE b.status = 'published' AND b.lat BETWEEN ?1 AND ?2 AND ${lngClause}
			 LIMIT ?5`
		)
		.bind(box.s, box.n, box.w, box.e, limit)
		.all<{ id: string; lat: number; lng: number; note: string | null; photo_key: string; created_at: number; display_name: string }>();
	return results.map((r) => ({
		id: r.id,
		lat: r.lat,
		lng: r.lng,
		note: r.note,
		photoKey: r.photo_key,
		displayName: r.display_name,
		added: new Date(r.created_at).toISOString().slice(0, 7)
	}));
}

export async function listByUser(db: D1Database, userId: string): Promise<Bench[]> {
	const { results } = await db.prepare(`SELECT ${COLUMNS} FROM benches WHERE user_id = ? ORDER BY created_at DESC`).bind(userId).all<Row>();
	return results.map(toBench);
}

export async function deleteBenchRow(db: D1Database, id: string): Promise<void> {
	await db.prepare('DELETE FROM benches WHERE id = ?').bind(id).run();
}

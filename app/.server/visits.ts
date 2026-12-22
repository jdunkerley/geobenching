import type { BenchStatus, ModerationStatus, VisitPhotoStatus } from './types';

/** How many visits the public bench detail lists. Admins see them all. */
export const VISIT_LIST_LIMIT = 20;

/**
 * True while a visit or a missing flag may be written: the bench is published and the user exists and is not
 * suspended. Every write includes it, so a ban or a takedown that lands mid-request stops the write.
 * Expects the bench id as ?1 and the user id as ?2.
 */
export const ELIGIBLE = `EXISTS (SELECT 1 FROM benches WHERE id = ?1 AND status = 'published')
	AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND banned = 0)`;

/** `YYYY-MM`: the only form in which a visit time is ever shown. */
export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

/**
 * Deletes the bench's missing reports. Runs in the same batch as a visit write and repeats that write's guard,
 * so within the transaction it clears exactly when the visit was written.
 */
const clearFlags = (db: D1Database, benchId: string, userId: string) =>
	db.prepare(`DELETE FROM missing_reports WHERE bench_id = ?1 AND ${ELIGIBLE}`).bind(benchId, userId);

/** A visit submission without a photo: sets the date, keeps any photo, clears the bench's missing reports. */
export async function recordVisit(db: D1Database, benchId: string, userId: string, now: number): Promise<boolean> {
	const [upsert] = await db.batch([
		db
			.prepare(
				`INSERT INTO visits (bench_id, user_id, visited_at)
				 SELECT ?1, ?2, ?3 WHERE ${ELIGIBLE}
				 ON CONFLICT (bench_id, user_id) DO UPDATE SET visited_at = excluded.visited_at`
			)
			.bind(benchId, userId, now),
		clearFlags(db, benchId, userId)
	]);
	return upsert.meta.changes > 0;
}

export interface VisitWrite {
	committed: boolean;
	/** The photo this write displaced. Its objects may be deleted once the write has committed. */
	previousPhotoKey: string | null;
}

/**
 * A visit submission with a photo whose objects are already stored. The previous key is read in the same
 * transaction as the write, so two overlapping replacements each displace exactly one key.
 */
export async function recordVisitWithPhoto(
	db: D1Database,
	benchId: string,
	userId: string,
	photoKey: string,
	now: number
): Promise<VisitWrite> {
	const [previous, upsert] = await db.batch<{ photo_key: string | null }>([
		db.prepare('SELECT photo_key FROM visits WHERE bench_id = ?1 AND user_id = ?2').bind(benchId, userId),
		db
			.prepare(
				`INSERT INTO visits (bench_id, user_id, visited_at, photo_key, photo_status, moderation_reason)
				 SELECT ?1, ?2, ?3, ?4, 'pending', NULL WHERE ${ELIGIBLE}
				 ON CONFLICT (bench_id, user_id) DO UPDATE SET
				   visited_at = excluded.visited_at, photo_key = excluded.photo_key, photo_status = 'pending', moderation_reason = NULL`
			)
			.bind(benchId, userId, now, photoKey),
		clearFlags(db, benchId, userId)
	]);
	const committed = upsert.meta.changes > 0;
	return { committed, previousPhotoKey: committed ? (previous.results[0]?.photo_key ?? null) : null };
}

/** Deletes a visit, whatever the bench's status, and says which photo it held. */
export async function deleteVisit(db: D1Database, benchId: string, userId: string): Promise<{ removed: boolean; photoKey: string | null }> {
	const [row, removal] = await db.batch<{ photo_key: string | null }>([
		db.prepare('SELECT photo_key FROM visits WHERE bench_id = ? AND user_id = ?').bind(benchId, userId),
		db.prepare('DELETE FROM visits WHERE bench_id = ? AND user_id = ?').bind(benchId, userId)
	]);
	return { removed: removal.meta.changes > 0, photoKey: row.results[0]?.photo_key ?? null };
}

/** A clean or hold verdict from the automated check: only for that upload, and only while nobody has decided it. */
export async function applyVisitVerdict(
	db: D1Database,
	photoKey: string,
	status: Exclude<ModerationStatus, 'rejected'>,
	reason: string | null
): Promise<boolean> {
	const update = await db
		.prepare(
			"UPDATE visits SET photo_status = ?2, moderation_reason = ?3 WHERE photo_key = ?1 AND photo_status = 'pending' AND moderation_reason IS NULL"
		)
		.bind(photoKey, status, reason)
		.run();
	return update.meta.changes > 0;
}

/** The state a photo update requires: `any` for an unsafe verdict on its own upload. */
export type PhotoExpectation = 'any' | 'pending' | 'published';

/** Rejects one upload: forgets its key (the caller deletes its objects afterwards) and keeps the reason for the visitor. */
export async function markVisitPhotoRejected(db: D1Database, photoKey: string, reason: string, expect: PhotoExpectation): Promise<boolean> {
	const update = await db
		.prepare(
			`UPDATE visits SET photo_key = NULL, photo_status = 'rejected', moderation_reason = ?2
			 WHERE photo_key = ?1 AND (?3 = 'any' OR photo_status = ?3)`
		)
		.bind(photoKey, reason, expect)
		.run();
	return update.meta.changes > 0;
}

/** An admin's approval of a photo still pending. Missing reports are not touched. */
export async function markVisitPhotoPublished(db: D1Database, photoKey: string): Promise<boolean> {
	const update = await db
		.prepare("UPDATE visits SET photo_status = 'published', moderation_reason = NULL WHERE photo_key = ? AND photo_status = 'pending'")
		.bind(photoKey)
		.run();
	return update.meta.changes > 0;
}

export interface VisitPhotoOwner {
	userId: string;
	photoStatus: VisitPhotoStatus | null;
	benchStatus: BenchStatus;
}

export async function getVisitByPhotoKey(db: D1Database, photoKey: string): Promise<VisitPhotoOwner | null> {
	const row = await db
		.prepare(
			'SELECT v.user_id, v.photo_status, b.status AS bench_status FROM visits v JOIN benches b ON b.id = v.bench_id WHERE v.photo_key = ?'
		)
		.bind(photoKey)
		.first<{ user_id: string; photo_status: VisitPhotoStatus | null; bench_status: BenchStatus }>();
	return row ? { userId: row.user_id, photoStatus: row.photo_status, benchStatus: row.bench_status } : null;
}

export interface UserVisit {
	benchId: string;
	benchNote: string | null;
	benchStatus: BenchStatus;
	benchOwnerId: string;
	benchPhotoKey: string;
	month: string;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

/** Everything about a user's own visits. Callers decide what of the bench may be shown. */
export async function listVisitsByUser(db: D1Database, userId: string): Promise<UserVisit[]> {
	const { results } = await db
		.prepare(
			`SELECT v.bench_id, v.visited_at, v.photo_key, v.photo_status, v.moderation_reason,
			        b.note, b.status, b.user_id AS owner_id, b.photo_key AS bench_photo_key
			 FROM visits v JOIN benches b ON b.id = v.bench_id
			 WHERE v.user_id = ? ORDER BY v.visited_at DESC`
		)
		.bind(userId)
		.all<{
			bench_id: string;
			visited_at: number;
			photo_key: string | null;
			photo_status: VisitPhotoStatus | null;
			moderation_reason: string | null;
			note: string | null;
			status: BenchStatus;
			owner_id: string;
			bench_photo_key: string;
		}>();
	return results.map((r) => ({
		benchId: r.bench_id,
		benchNote: r.note,
		benchStatus: r.status,
		benchOwnerId: r.owner_id,
		benchPhotoKey: r.bench_photo_key,
		month: monthOf(r.visited_at),
		photoKey: r.photo_key,
		photoStatus: r.photo_status,
		moderationReason: r.moderation_reason
	}));
}

export interface HeldVisitPhoto {
	photoKey: string;
	benchId: string;
	benchNote: string | null;
	visitorName: string;
	moderationReason: string | null;
}

/** Every pending visit photo: held by the check (with a reason) or undecided (no reason, for example when the verdict write failed). */
export async function listHeldVisitPhotos(db: D1Database): Promise<HeldVisitPhoto[]> {
	const { results } = await db
		.prepare(
			`SELECT v.photo_key, v.bench_id, b.note, u.display_name, v.moderation_reason
			 FROM visits v JOIN users u ON u.id = v.user_id JOIN benches b ON b.id = v.bench_id
			 WHERE v.photo_status = 'pending' ORDER BY v.visited_at ASC`
		)
		.all<{ photo_key: string; bench_id: string; note: string | null; display_name: string; moderation_reason: string | null }>();
	return results.map((r) => ({
		photoKey: r.photo_key,
		benchId: r.bench_id,
		benchNote: r.note,
		visitorName: r.display_name,
		moderationReason: r.moderation_reason
	}));
}

export interface QueuedBenchVisitPhoto {
	benchId: string;
	photoKey: string;
	visitorName: string;
}

/** Published visit photos of benches in the review queue, so an admin can remove them while reviewing reports. */
export async function listPublishedVisitPhotosOfQueuedBenches(db: D1Database): Promise<QueuedBenchVisitPhoto[]> {
	const { results } = await db
		.prepare(
			`SELECT v.bench_id, v.photo_key, u.display_name
			 FROM visits v JOIN users u ON u.id = v.user_id JOIN benches b ON b.id = v.bench_id
			 WHERE v.photo_status = 'published' AND b.status = 'pending' ORDER BY v.visited_at DESC`
		)
		.all<{ bench_id: string; photo_key: string; display_name: string }>();
	return results.map((r) => ({ benchId: r.bench_id, photoKey: r.photo_key, visitorName: r.display_name }));
}

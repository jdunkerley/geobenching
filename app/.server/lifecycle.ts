import { getBench } from './benches';
import { deletePhotos } from './photos';
import { QUEUE_REVISION } from './reports';
import { subjectKeyFor } from './subject';
import type { User } from './types';
import { deleteVisit, markVisitPhotoPublished, markVisitPhotoRejected } from './visits';

/** Storage is cleaned up after the database; a failure leaves an orphaned object, never a row pointing at nothing. */
async function tryDeletePhotos(bucket: R2Bucket, photoKey: string): Promise<void> {
	try {
		await deletePhotos(bucket, photoKey);
	} catch (error) {
		console.error('Could not delete photos', photoKey, error);
	}
}

export async function removeBench(db: D1Database, bucket: R2Bucket, benchId: string, actor: User): Promise<boolean> {
	const bench = await getBench(db, benchId);
	if (!bench) return false;
	if (bench.userId !== actor.id && actor.role !== 'admin') return false;
	// One transaction: the visit photos listed are exactly the ones whose rows the delete removes (visits cascade).
	const [visitPhotos] = await db.batch<{ photo_key: string }>([
		db.prepare('SELECT photo_key FROM visits WHERE bench_id = ? AND photo_key IS NOT NULL').bind(benchId),
		db.prepare('DELETE FROM benches WHERE id = ?').bind(benchId)
	]);
	await tryDeletePhotos(bucket, bench.photoKey);
	for (const { photo_key } of visitPhotos.results) await tryDeletePhotos(bucket, photo_key);
	return true;
}

/**
 * Removes the user's own visit to a bench, whatever the bench's status, then its photo. The key is read in the
 * same transaction as the delete, so the objects deleted are exactly the ones the removed row referenced.
 */
export async function removeVisit(db: D1Database, bucket: R2Bucket, benchId: string, userId: string): Promise<boolean> {
	const { removed, photoKey } = await deleteVisit(db, benchId, userId);
	if (photoKey) await tryDeletePhotos(bucket, photoKey);
	return removed;
}

const APPROVING = '__approving__';

/**
 * Publishes a bench that is still in the queue exactly as the admin saw it. `revision` comes from the queue
 * page (see QUEUE_REVISION): if the bench has left the queue, or left and come back with new reports since
 * that page was loaded, nothing changes and false is returned. Old reports are cleared in the same
 * transaction, so a report filed just after the bench goes live again is kept.
 */
export async function approveBench(db: D1Database, benchId: string, revision: string): Promise<boolean> {
	const marked = "status = 'pending' AND moderation_reason = ?";
	const results = await db.batch([
		// Claim the bench first; the next two statements only act on a bench this call has claimed.
		db
			.prepare(`UPDATE benches AS b SET moderation_reason = ?1 WHERE b.id = ?2 AND b.status = 'pending' AND (${QUEUE_REVISION}) = ?3`)
			.bind(APPROVING, benchId, revision),
		db
			.prepare(`DELETE FROM reports WHERE bench_id = ?1 AND EXISTS (SELECT 1 FROM benches WHERE id = ?1 AND ${marked.replace('?', '?2')})`)
			.bind(benchId, APPROVING),
		db.prepare(`UPDATE benches SET status = 'published', moderation_reason = NULL WHERE id = ? AND ${marked}`).bind(benchId, APPROVING)
	]);
	return results[2].meta.changes > 0;
}

/**
 * Rejects a bench still in the queue exactly as the admin saw it, then deletes its photos. `revision` comes from the
 * queue page (see QUEUE_REVISION) and is compared in the same statement that rejects. Returns false, having changed
 * nothing, when the bench has left the queue since the page loaded (another admin approved it or marked it gone), or
 * left and came back with new reports, so a stale Reject never overwrites that decision or deletes the photos of a
 * bench whose new queue entry nobody has reviewed yet.
 */
export async function rejectBench(db: D1Database, bucket: R2Bucket, benchId: string, revision: string): Promise<boolean> {
	const rejected = await db
		.prepare(
			`UPDATE benches AS b SET status = 'rejected', moderation_reason = 'Rejected by a moderator.'
			 WHERE b.id = ?1 AND b.status = 'pending' AND (${QUEUE_REVISION}) = ?2 RETURNING photo_key`
		)
		.bind(benchId, revision)
		.first<{ photo_key: string }>();
	if (!rejected) return false;
	await tryDeletePhotos(bucket, rejected.photo_key);
	return true;
}

export type BanResult = 'banned' | 'not_found' | 'is_admin';

/**
 * Suspends a Google account (see banBenchOwner and banVisitor). The subject key outlives the account, so deleting it
 * and signing in again does not lift the ban. Everything targets the Google account, not a row id, so it still lands
 * if the account was deleted and recreated a moment ago; account creation checks banned_subjects in its own insert.
 * With `heldPhotoKey`, every statement also requires
 * that photo to still be pending and uploaded by this non-admin account, checked inside the same transaction;
 * returns false, having changed nothing, when it no longer is.
 */
async function banSubject(db: D1Database, bucket: R2Bucket, sub: string, heldPhotoKey?: string): Promise<boolean> {
	const subjectKey = await subjectKeyFor(sub);
	const owner = '(SELECT id FROM users WHERE google_sub = ?1)';
	// ?1 is always the Google account; the guard's photo key takes the next free parameter of each statement.
	const guard = (n: number) =>
		heldPhotoKey === undefined
			? ''
			: ` AND EXISTS (SELECT 1 FROM visits gv JOIN users gu ON gu.id = gv.user_id
			     WHERE gv.photo_key = ?${n} AND gv.photo_status = 'pending' AND gu.google_sub = ?1 AND gu.role <> 'admin')`;
	const extra = heldPhotoKey === undefined ? [] : [heldPhotoKey];
	const statements = [
		db.prepare(`SELECT 1 AS ok WHERE ?1 IS NOT NULL${guard(2)}`).bind(sub, ...extra),
		db
			.prepare(`INSERT OR IGNORE INTO banned_subjects (subject_key, created_at) SELECT ?2, ?3 WHERE 1${guard(4)}`)
			.bind(sub, subjectKey, Date.now(), ...extra),
		db.prepare(`UPDATE users SET banned = 1 WHERE google_sub = ?1${guard(2)}`).bind(sub, ...extra),
		db.prepare(`DELETE FROM sessions WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra),
		db
			.prepare(`UPDATE benches SET status = 'rejected', moderation_reason = 'Account suspended.' WHERE user_id IN ${owner}${guard(2)}`)
			.bind(sub, ...extra),
		// Read in the transaction that suspends the account, which can then add no more benches: this list is complete.
		db.prepare(`SELECT photo_key FROM benches WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra),
		// The user's own visits and flags go. Other people's visits to the user's benches stay; those benches are
		// now rejected, so their visit photos are hidden by the access rules.
		db.prepare(`SELECT photo_key FROM visits WHERE user_id IN ${owner} AND photo_key IS NOT NULL${guard(2)}`).bind(sub, ...extra),
		db.prepare(`DELETE FROM missing_reports WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra),
		// Last: the guard looks at the held visit itself, which this statement removes.
		db.prepare(`DELETE FROM visits WHERE user_id IN ${owner}${guard(2)}`).bind(sub, ...extra)
	];
	const results = await db.batch<{ ok?: number; photo_key?: string }>(statements);
	if (results[0].results.length === 0) return false;
	// Both key lists come from the batch, so nothing after it can fail before the objects are deleted.
	const benchPhotos = results[5].results as { photo_key: string }[];
	const visitPhotos = results[6].results as { photo_key: string }[];
	for (const { photo_key } of [...benchPhotos, ...visitPhotos]) await tryDeletePhotos(bucket, photo_key);
	return true;
}

/** Says what happened, so the caller never reports a ban that was not recorded. */
export async function banUser(db: D1Database, bucket: R2Bucket, userId: string): Promise<BanResult> {
	const user = await db
		.prepare('SELECT role, google_sub FROM users WHERE id = ?')
		.bind(userId)
		.first<{ role: string; google_sub: string }>();
	if (!user) return 'not_found';
	if (user.role === 'admin') return 'is_admin';
	await banSubject(db, bucket, user.google_sub);
	return 'banned';
}

/**
 * Bans the owner of a bench. The bench, its owner's role and the Google account are read in one query,
 * so there is no gap in which the owner can delete the account between finding the bench and banning.
 */
export async function banBenchOwner(db: D1Database, bucket: R2Bucket, benchId: string): Promise<BanResult> {
	const owner = await db
		.prepare('SELECT u.role, u.google_sub FROM benches b JOIN users u ON u.id = b.user_id WHERE b.id = ?')
		.bind(benchId)
		.first<{ role: string; google_sub: string }>();
	if (!owner) return 'not_found';
	if (owner.role === 'admin') return 'is_admin';
	await banSubject(db, bucket, owner.google_sub);
	return 'banned';
}

/** `stale`: the held photo the admin saw has since been approved, replaced or removed. */
export type VisitorBanResult = 'banned' | 'is_admin' | 'stale';

/**
 * Bans the visitor who uploaded a held visit photo. The subject is found only through that upload while it is
 * still pending, joined to its user in one query, and the ban batch re-checks the same condition in its own
 * transaction, so a card for a photo that has since been approved, replaced or removed bans nobody, even if
 * that happens while this request runs. The ban itself is the same subject-based ban as for bench owners.
 */
export async function banVisitor(db: D1Database, bucket: R2Bucket, photoKey: string): Promise<VisitorBanResult> {
	const visitor = await db
		.prepare(
			"SELECT u.role, u.google_sub FROM visits v JOIN users u ON u.id = v.user_id WHERE v.photo_key = ? AND v.photo_status = 'pending'"
		)
		.bind(photoKey)
		.first<{ role: string; google_sub: string }>();
	if (!visitor) return 'stale';
	if (visitor.role === 'admin') return 'is_admin';
	return (await banSubject(db, bucket, visitor.google_sub, photoKey)) ? 'banned' : 'stale';
}

/** Publishes a visit photo still pending. False if it has changed since the admin's page loaded. */
export function approveVisitPhoto(db: D1Database, photoKey: string): Promise<boolean> {
	return markVisitPhotoPublished(db, photoKey);
}

/** Rejects a visit photo still pending, then deletes its objects. */
export async function rejectVisitPhoto(db: D1Database, bucket: R2Bucket, photoKey: string): Promise<boolean> {
	const changed = await markVisitPhotoRejected(db, photoKey, 'Rejected by a moderator.', 'pending');
	if (changed) await tryDeletePhotos(bucket, photoKey);
	return changed;
}

/** Takes down a published visit photo, then deletes its objects. The visit itself stays. */
export async function removeVisitPhoto(db: D1Database, bucket: R2Bucket, photoKey: string): Promise<boolean> {
	const changed = await markVisitPhotoRejected(db, photoKey, 'Removed by a moderator.', 'published');
	if (changed) await tryDeletePhotos(bucket, photoKey);
	return changed;
}

export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	// One transaction: the photo lists and the delete see the same rows, so an upload landing at that moment cannot
	// leave photos behind. Benches, sessions, reports, visits and flags go with the user via ON DELETE CASCADE,
	// including other people's visits to the user's benches.
	const [benchPhotos, visitPhotos] = await db.batch<{ photo_key: string }>([
		db.prepare('SELECT photo_key FROM benches WHERE user_id = ?').bind(userId),
		db
			.prepare(
				`SELECT photo_key FROM visits
				 WHERE photo_key IS NOT NULL AND (user_id = ?1 OR bench_id IN (SELECT id FROM benches WHERE user_id = ?1))`
			)
			.bind(userId),
		db.prepare('DELETE FROM users WHERE id = ?').bind(userId)
	]);
	for (const { photo_key } of [...benchPhotos.results, ...visitPhotos.results]) await tryDeletePhotos(bucket, photo_key);
}

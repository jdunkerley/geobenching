import { deleteBenchRow, getBench, setBenchStatus } from './benches';
import { deletePhotos } from './photos';
import { QUEUE_REVISION } from './reports';
import { subjectKeyFor } from './subject';
import type { User } from './types';
import { deleteVisit } from './visits';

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
	await deleteBenchRow(db, benchId);
	await tryDeletePhotos(bucket, bench.photoKey);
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

export async function rejectBench(db: D1Database, bucket: R2Bucket, benchId: string): Promise<void> {
	const bench = await getBench(db, benchId);
	if (!bench) return;
	await setBenchStatus(db, benchId, 'rejected', 'Rejected by a moderator.');
	await tryDeletePhotos(bucket, bench.photoKey);
}

export type BanResult = 'banned' | 'not_found' | 'is_admin';

/**
 * Suspends a Google account. The subject key outlives the account, so deleting it and signing in again
 * does not lift the ban. Everything targets the Google account, not a row id, so it still lands if the
 * account was deleted and recreated a moment ago; account creation checks banned_subjects in its own insert.
 */
async function banSubject(db: D1Database, bucket: R2Bucket, sub: string): Promise<void> {
	const subjectKey = await subjectKeyFor(sub);
	const owner = '(SELECT id FROM users WHERE google_sub = ?)';
	await db.batch([
		db.prepare('INSERT OR IGNORE INTO banned_subjects (subject_key, created_at) VALUES (?, ?)').bind(subjectKey, Date.now()),
		db.prepare('UPDATE users SET banned = 1 WHERE google_sub = ?').bind(sub),
		db.prepare(`DELETE FROM sessions WHERE user_id IN ${owner}`).bind(sub),
		db.prepare(`UPDATE benches SET status = 'rejected', moderation_reason = 'Account suspended.' WHERE user_id IN ${owner}`).bind(sub)
	]);
	// Read after the batch: a suspended account cannot add benches, so this list is complete.
	const { results } = await db.prepare(`SELECT photo_key FROM benches WHERE user_id IN ${owner}`).bind(sub).all<{ photo_key: string }>();
	for (const { photo_key } of results) await tryDeletePhotos(bucket, photo_key);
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

export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	// One transaction: the photo list and the delete see the same benches, so an upload landing
	// at that moment cannot leave photos behind. Benches, sessions and reports go with the user via ON DELETE CASCADE.
	const [keys] = await db.batch<{ photo_key: string }>([
		db.prepare('SELECT photo_key FROM benches WHERE user_id = ?').bind(userId),
		db.prepare('DELETE FROM users WHERE id = ?').bind(userId)
	]);
	for (const { photo_key } of keys.results) await tryDeletePhotos(bucket, photo_key);
}

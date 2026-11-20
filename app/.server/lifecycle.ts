import { deleteBenchRow, getBench, setBenchStatus } from './benches';
import { deletePhotos } from './photos';
import { subjectKeyFor } from './subject';
import type { User } from './types';

/** Storage is cleaned up after the database; a failure leaves an orphaned object, never a row pointing at nothing. */
async function tryDeletePhotos(bucket: R2Bucket, photoKey: string): Promise<void> {
	try {
		await deletePhotos(bucket, photoKey);
	} catch (error) {
		console.error('Could not delete photos', photoKey, error);
	}
}

async function photoKeysOf(db: D1Database, userId: string): Promise<string[]> {
	const { results } = await db.prepare('SELECT photo_key FROM benches WHERE user_id = ?').bind(userId).all<{ photo_key: string }>();
	return results.map((r) => r.photo_key);
}

export async function removeBench(db: D1Database, bucket: R2Bucket, benchId: string, actor: User): Promise<boolean> {
	const bench = await getBench(db, benchId);
	if (!bench) return false;
	if (bench.userId !== actor.id && actor.role !== 'admin') return false;
	await deleteBenchRow(db, benchId);
	await tryDeletePhotos(bucket, bench.photoKey);
	return true;
}

/** Only a pending bench can be approved; reports are cleared only if the status actually changed. */
export async function approveBench(db: D1Database, benchId: string): Promise<void> {
	// One transaction, reports first: a report filed just after the bench goes live again is kept.
	await db.batch([
		db
			.prepare("DELETE FROM reports WHERE bench_id = ?1 AND EXISTS (SELECT 1 FROM benches WHERE id = ?1 AND status = 'pending')")
			.bind(benchId),
		db.prepare("UPDATE benches SET status = 'published', moderation_reason = NULL WHERE id = ? AND status = 'pending'").bind(benchId)
	]);
}

export async function rejectBench(db: D1Database, bucket: R2Bucket, benchId: string): Promise<void> {
	const bench = await getBench(db, benchId);
	if (!bench) return;
	await setBenchStatus(db, benchId, 'rejected', 'Rejected by a moderator.');
	await tryDeletePhotos(bucket, bench.photoKey);
}

export async function banUser(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	const user = await db
		.prepare('SELECT role, google_sub FROM users WHERE id = ?')
		.bind(userId)
		.first<{ role: string; google_sub: string }>();
	if (!user || user.role === 'admin') return;
	const sub = user.google_sub;
	const subjectKey = await subjectKeyFor(sub);
	const owner = '(SELECT id FROM users WHERE google_sub = ?)';
	// The subject key outlives the account, so deleting it and signing in again does not lift the ban.
	// Everything targets the Google account, not the row id, so it still lands if the account was
	// deleted and recreated a moment ago; account creation checks banned_subjects in its own insert.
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

export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	const keys = await photoKeysOf(db, userId);
	// benches, sessions and reports go with the user via ON DELETE CASCADE
	await db.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
	for (const key of keys) await tryDeletePhotos(bucket, key);
}

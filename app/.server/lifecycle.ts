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
	const update = await db
		.prepare("UPDATE benches SET status = 'published', moderation_reason = NULL WHERE id = ? AND status = 'pending'")
		.bind(benchId)
		.run();
	if (update.meta.changes === 0) return;
	await db.prepare('DELETE FROM reports WHERE bench_id = ?').bind(benchId).run();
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
	const subjectKey = await subjectKeyFor(user.google_sub);
	const keys = await photoKeysOf(db, userId);
	// The subject key outlives the account, so deleting it and signing in again does not lift the ban.
	await db.batch([
		db.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(userId),
		db.prepare('INSERT OR IGNORE INTO banned_subjects (subject_key, created_at) VALUES (?, ?)').bind(subjectKey, Date.now()),
		db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
		db.prepare("UPDATE benches SET status = 'rejected', moderation_reason = 'Account suspended.' WHERE user_id = ?").bind(userId)
	]);
	for (const key of keys) await tryDeletePhotos(bucket, key);
}

export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	const keys = await photoKeysOf(db, userId);
	// benches, sessions and reports go with the user via ON DELETE CASCADE
	await db.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
	for (const key of keys) await tryDeletePhotos(bucket, key);
}

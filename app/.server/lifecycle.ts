import { deleteBenchRow, getBench, setBenchStatus } from './benches';
import { deletePhotos } from './photos';
import type { User } from './types';

async function photoKeysOf(db: D1Database, userId: string): Promise<string[]> {
	const { results } = await db.prepare('SELECT photo_key FROM benches WHERE user_id = ?').bind(userId).all<{ photo_key: string }>();
	return results.map((r) => r.photo_key);
}

export async function removeBench(db: D1Database, bucket: R2Bucket, benchId: string, actor: User): Promise<boolean> {
	const bench = await getBench(db, benchId);
	if (!bench) return false;
	if (bench.userId !== actor.id && actor.role !== 'admin') return false;
	await deletePhotos(bucket, bench.photoKey);
	await deleteBenchRow(db, benchId);
	return true;
}

export async function approveBench(db: D1Database, benchId: string): Promise<void> {
	await db.prepare('DELETE FROM reports WHERE bench_id = ?').bind(benchId).run();
	await setBenchStatus(db, benchId, 'published', null);
}

export async function rejectBench(db: D1Database, bucket: R2Bucket, benchId: string): Promise<void> {
	const bench = await getBench(db, benchId);
	if (!bench) return;
	await deletePhotos(bucket, bench.photoKey);
	await setBenchStatus(db, benchId, 'rejected', 'Rejected by a moderator.');
}

export async function banUser(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	await db.prepare('UPDATE users SET banned = 1 WHERE id = ?').bind(userId).run();
	await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
	for (const key of await photoKeysOf(db, userId)) await deletePhotos(bucket, key);
	await db
		.prepare("UPDATE benches SET status = 'rejected', moderation_reason = 'Account suspended.' WHERE user_id = ?")
		.bind(userId)
		.run();
}

export async function deleteAccount(db: D1Database, bucket: R2Bucket, userId: string): Promise<void> {
	for (const key of await photoKeysOf(db, userId)) await deletePhotos(bucket, key);
	// benches, sessions and reports go with the user via ON DELETE CASCADE
	await db.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
}

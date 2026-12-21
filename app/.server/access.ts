import { getBenchByPhotoKey } from './benches';
import { getPhoto } from './photos';
import type { Bench, PhotoSize, User } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** One day, so a photo that is taken down leaves browser caches within a day. */
const PUBLIC_CACHE = 'public, max-age=86400';
const PRIVATE_CACHE = 'private, no-store';

const isPublicBench = (status: Bench['status']) => status === 'published' || status === 'gone';

export function canViewPhoto(bench: Pick<Bench, 'status' | 'userId'>, viewer: User | null): boolean {
	if (isPublicBench(bench.status)) return true;
	if (bench.status === 'pending') {
		return viewer !== null && (viewer.id === bench.userId || viewer.role === 'admin');
	}
	return false;
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function servePhoto(db: D1Database, bucket: R2Bucket, viewer: User | null, key: string, size: string): Promise<Response> {
	if (!UUID.test(key) || (size !== 'main' && size !== 'thumb')) return notFound();
	const bench = await getBenchByPhotoKey(db, key);
	if (!bench || !canViewPhoto(bench, viewer)) return notFound();
	const object = await getPhoto(bucket, key, size as PhotoSize);
	if (!object) return notFound();
	return new Response(object.body, {
		headers: {
			'content-type': 'image/jpeg',
			'x-content-type-options': 'nosniff',
			'cache-control': isPublicBench(bench.status) ? PUBLIC_CACHE : PRIVATE_CACHE
		}
	});
}

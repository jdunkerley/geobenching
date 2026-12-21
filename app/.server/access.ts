import { getBenchByPhotoKey } from './benches';
import { getPhoto } from './photos';
import type { Bench, PhotoSize, User } from './types';
import { getVisitByPhotoKey, type VisitPhotoOwner } from './visits';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** One day, so a photo that is taken down leaves browser caches within a day. */
const PUBLIC_CACHE = 'public, max-age=86400';
const PRIVATE_CACHE = 'private, no-store';

/** Who may fetch a photo: anyone (and caches), only the uploader and admins (never cached), or nobody. */
export type PhotoAccess = 'public' | 'private' | null;

const isPublicBench = (status: Bench['status']) => status === 'published' || status === 'gone';
const mayReview = (uploaderId: string, viewer: User | null) => viewer !== null && (viewer.id === uploaderId || viewer.role === 'admin');

export function canViewPhoto(bench: Pick<Bench, 'status' | 'userId'>, viewer: User | null): boolean {
	if (isPublicBench(bench.status)) return true;
	if (bench.status === 'pending') return mayReview(bench.userId, viewer);
	return false;
}

/** The visit photo row of the spec's access table. */
export function visitPhotoAccess(visit: VisitPhotoOwner, viewer: User | null): PhotoAccess {
	if (visit.photoStatus === 'published' && isPublicBench(visit.benchStatus)) return 'public';
	if ((visit.photoStatus === 'published' || visit.photoStatus === 'pending') && mayReview(visit.userId, viewer)) return 'private';
	return null;
}

/** Looks the key up as a bench photo first, then as a visit photo. */
async function accessFor(db: D1Database, key: string, viewer: User | null): Promise<PhotoAccess> {
	const bench = await getBenchByPhotoKey(db, key);
	if (bench) {
		if (!canViewPhoto(bench, viewer)) return null;
		return isPublicBench(bench.status) ? 'public' : 'private';
	}
	const visit = await getVisitByPhotoKey(db, key);
	return visit ? visitPhotoAccess(visit, viewer) : null;
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export async function servePhoto(db: D1Database, bucket: R2Bucket, viewer: User | null, key: string, size: string): Promise<Response> {
	if (!UUID.test(key) || (size !== 'main' && size !== 'thumb')) return notFound();
	const access = await accessFor(db, key, viewer);
	if (!access) return notFound();
	const object = await getPhoto(bucket, key, size as PhotoSize);
	if (!object) return notFound();
	return new Response(object.body, {
		headers: {
			'content-type': 'image/jpeg',
			'x-content-type-options': 'nosniff',
			'cache-control': access === 'public' ? PUBLIC_CACHE : PRIVATE_CACHE
		}
	});
}

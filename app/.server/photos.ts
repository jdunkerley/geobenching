import type { PhotoSize } from './types';

export function photoObjectKey(photoKey: string, size: PhotoSize): string {
	return `${photoKey}/${size}.jpg`;
}

export async function putPhoto(bucket: R2Bucket, photoKey: string, size: PhotoSize, bytes: Uint8Array): Promise<void> {
	await bucket.put(photoObjectKey(photoKey, size), bytes, { httpMetadata: { contentType: 'image/jpeg' } });
}

export function getPhoto(bucket: R2Bucket, photoKey: string, size: PhotoSize): Promise<R2ObjectBody | null> {
	return bucket.get(photoObjectKey(photoKey, size));
}

export async function deletePhotos(bucket: R2Bucket, photoKey: string): Promise<void> {
	await bucket.delete([photoObjectKey(photoKey, 'main'), photoObjectKey(photoKey, 'thumb')]);
}

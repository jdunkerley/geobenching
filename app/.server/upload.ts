import { insertBench, setBenchStatus } from './benches';
import { sanitiseJpeg } from './jpeg';
import { combineVerdicts, decide } from './moderation/decide';
import { deletePhotos, putPhoto } from './photos';
import { checkUploadLimit, recordUpload } from './ratelimit';
import type { BenchStatus, Moderator, User } from './types';

export const LIMITS = {
	mainBytes: 1_500_000,
	thumbBytes: 150_000,
	mainEdge: 1600,
	thumbEdge: 400,
	noteChars: 280
} as const;

export interface UploadDeps {
	db: D1Database;
	bucket: R2Bucket;
	moderator: Moderator;
	now?: () => number;
}

export interface UploadInput {
	main: Uint8Array;
	thumb: Uint8Array;
	lat: number;
	lng: number;
	note: string | null;
}

export type UploadResult =
	| { kind: 'created'; benchId: string; status: BenchStatus; message: string }
	| { kind: 'error'; httpStatus: 400 | 429 | 500; message: string; resetAt?: number };

const roundCoordinate = (degrees: number) => Math.round(degrees * 100_000) / 100_000;

const bad = (message: string): UploadResult => ({ kind: 'error', httpStatus: 400, message });

const MESSAGES: Record<BenchStatus, string> = {
	published: 'Your bench is on the map.',
	pending: 'Your bench is waiting for review.',
	rejected: 'Your photo was not accepted.'
};

export async function createBench(deps: UploadDeps, user: User, input: UploadInput): Promise<UploadResult> {
	const now = (deps.now ?? Date.now)();

	if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) return bad('Latitude is out of range.');
	if (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) return bad('Longitude is out of range.');
	const note = input.note?.trim() || null;
	if (note && note.length > LIMITS.noteChars) return bad(`Notes can be at most ${LIMITS.noteChars} characters.`);
	if (input.main.length > LIMITS.mainBytes) return bad('The photo is too large.');
	if (input.thumb.length > LIMITS.thumbBytes) return bad('The thumbnail is too large.');

	const main = sanitiseJpeg(input.main, LIMITS.mainEdge);
	if (!main.ok) return bad(`The photo could not be used: ${main.error}.`);
	const thumb = sanitiseJpeg(input.thumb, LIMITS.thumbEdge);
	if (!thumb.ok) return bad(`The thumbnail could not be used: ${thumb.error}.`);

	const limit = await checkUploadLimit(deps.db, user.id, now);
	if (!limit.ok) {
		return { kind: 'error', httpStatus: 429, message: 'You have reached the daily upload limit.', resetAt: limit.resetAt };
	}

	// 5 decimal places is about 1 m: enough to find the bench, without publishing device precision.
	const lat = roundCoordinate(input.lat);
	const lng = roundCoordinate(input.lng);
	const benchId = crypto.randomUUID();
	const photoKey = crypto.randomUUID();
	try {
		await putPhoto(deps.bucket, photoKey, 'main', main.bytes);
		await putPhoto(deps.bucket, photoKey, 'thumb', thumb.bytes);
	} catch (error) {
		console.error('Could not save photos', error);
		await deletePhotos(deps.bucket, photoKey).catch((cleanupError) => console.error('Could not delete photos', cleanupError));
		return { kind: 'error', httpStatus: 500, message: 'The photo could not be saved. Please try again.' };
	}

	try {
		await insertBench(deps.db, { id: benchId, userId: user.id, lat, lng, note, photoKey, now });
	} catch (error) {
		console.error('Could not insert bench', error);
		await deletePhotos(deps.bucket, photoKey).catch((cleanupError) => console.error('Could not delete photos', cleanupError));
		return { kind: 'error', httpStatus: 500, message: 'The photo could not be saved. Please try again.' };
	}

	// Counted once the row exists, so held and rejected uploads use a slot but failed ones do not.
	try {
		await recordUpload(deps.db, user.id, now);
	} catch (error) {
		console.error('Could not record upload', error);
	}

	let outcome: { status: BenchStatus; reason: string | null };
	try {
		const [mainVerdict, thumbVerdict] = await Promise.all([
			deps.moderator.moderate(main.bytes),
			deps.moderator.moderate(thumb.bytes)
		]);
		outcome = decide(combineVerdicts(mainVerdict, thumbVerdict));
	} catch (error) {
		console.error('Moderation failed', error);
		outcome = { status: 'pending', reason: 'The automated check was unavailable, so it is waiting for review.' };
	}

	await setBenchStatus(deps.db, benchId, outcome.status, outcome.reason);
	if (outcome.status === 'rejected') {
		try {
			await deletePhotos(deps.bucket, photoKey);
		} catch (error) {
			console.error('Could not delete rejected photos', error);
		}
	}

	return { kind: 'created', benchId, status: outcome.status, message: outcome.reason ?? MESSAGES[outcome.status] };
}

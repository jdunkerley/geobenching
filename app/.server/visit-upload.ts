import { sanitiseJpeg } from './jpeg';
import { type CheckResult, checkImages } from './moderation/check';
import { deletePhotos, putPhoto } from './photos';
import { releaseUpload, reserveUpload } from './ratelimit';
import type { ModerationStatus, Moderator, User } from './types';
import { LIMITS } from './upload';
import { applyVisitVerdict, getVisitByPhotoKey, markVisitPhotoRejected, recordVisit, recordVisitWithPhoto } from './visits';

export interface VisitDeps {
	db: D1Database;
	bucket: R2Bucket;
	moderator: Moderator;
	now?: () => number;
}

export interface VisitPhoto {
	main: Uint8Array;
	thumb: Uint8Array;
}

export type VisitPhotoOutcome = { status: ModerationStatus; message: string };

export type VisitResult =
	| { kind: 'visited'; photo: VisitPhotoOutcome | null }
	| { kind: 'error'; httpStatus: 400 | 404 | 429 | 500; message: string; resetAt?: number };

const NOT_FOUND: VisitResult = { kind: 'error', httpStatus: 404, message: 'Bench not found.' };
const NOT_SAVED: VisitResult = { kind: 'error', httpStatus: 500, message: 'The visit could not be saved. Please try again.' };
const bad = (message: string): VisitResult => ({ kind: 'error', httpStatus: 400, message });

const MESSAGES: Record<ModerationStatus, string> = {
	published: 'Thanks for visiting. Your photo is on the bench.',
	pending: 'Thanks for visiting. Your photo is waiting for review.',
	rejected: 'Thanks for visiting. Your photo was not accepted.'
};
const REPLACED = 'This photo has since been replaced or removed.';

/** R2 is cleaned up after the database; a failure leaves an unreachable object, never a row pointing at nothing. */
async function tryDeletePhotos(bucket: R2Bucket, photoKey: string): Promise<void> {
	try {
		await deletePhotos(bucket, photoKey);
	} catch (error) {
		console.error('Could not delete visit photos', photoKey, error);
	}
}

/**
 * A visit submission: records the visit (clearing the bench's missing reports) and, with a photo, stores and
 * checks it. Without a photo nothing touches R2, the upload limit or the moderator.
 */
export async function submitVisit(deps: VisitDeps, user: User, benchId: string, photo: VisitPhoto | null): Promise<VisitResult> {
	const now = (deps.now ?? Date.now)();

	if (!photo) {
		try {
			return (await recordVisit(deps.db, benchId, user.id, now)) ? { kind: 'visited', photo: null } : NOT_FOUND;
		} catch (error) {
			console.error('Could not record visit', error);
			return NOT_SAVED;
		}
	}

	if (photo.main.length > LIMITS.mainBytes) return bad('The photo is too large.');
	if (photo.thumb.length > LIMITS.thumbBytes) return bad('The thumbnail is too large.');
	const main = sanitiseJpeg(photo.main, LIMITS.mainEdge);
	if (!main.ok) return bad(`The photo could not be used: ${main.error}.`);
	const thumb = sanitiseJpeg(photo.thumb, LIMITS.thumbEdge);
	if (!thumb.ok) return bad(`The thumbnail could not be used: ${thumb.error}.`);

	// The slot is taken before any storage or AI work, as for bench photos; it is shared with them.
	let slot: Awaited<ReturnType<typeof reserveUpload>>;
	try {
		slot = await reserveUpload(deps.db, user.id, now);
	} catch (error) {
		console.error('Could not reserve an upload slot', error);
		return NOT_SAVED;
	}
	if (!slot.ok) {
		// The account was deleted after this request was authenticated.
		if (slot.reason === 'no_owner') return NOT_FOUND;
		return { kind: 'error', httpStatus: 429, message: 'You have reached the daily upload limit.', resetAt: slot.resetAt };
	}
	const slotId = slot.id;
	const photoKey = crypto.randomUUID();

	/** Undoes a failed upload: the new objects go and the slot is given back. The visit and any earlier photo are untouched. */
	const abandon = async (result: VisitResult): Promise<VisitResult> => {
		await tryDeletePhotos(deps.bucket, photoKey);
		await releaseUpload(deps.db, slotId).catch((error) => console.error('Could not release upload slot', error));
		return result;
	};

	try {
		await putPhoto(deps.bucket, photoKey, 'main', main.bytes);
		await putPhoto(deps.bucket, photoKey, 'thumb', thumb.bytes);
	} catch (error) {
		console.error('Could not save visit photos', error);
		return abandon(NOT_SAVED);
	}

	let previousPhotoKey: string | null;
	try {
		const write = await recordVisitWithPhoto(deps.db, benchId, user.id, photoKey, now);
		// The bench is no longer published, or the visitor was suspended or deleted mid-request.
		if (!write.committed) return abandon(NOT_FOUND);
		previousPhotoKey = write.previousPhotoKey;
	} catch (error) {
		console.error('Could not record visit', error);
		return abandon(NOT_SAVED);
	}
	// No row references the displaced key any more, so its objects can go.
	if (previousPhotoKey) await tryDeletePhotos(deps.bucket, previousPhotoKey);

	// From here the visit counts and the slot is kept, whatever the verdict.
	const outcome = await checkImages(deps.moderator, main.bytes, thumb.bytes);
	return { kind: 'visited', photo: await applyOutcome(deps, photoKey, outcome) };
}

/**
 * Records the check's result against this upload's key only. If writing it fails, the photo stays pending with
 * no reason, so it appears in the admin queue.
 */
async function applyOutcome(deps: VisitDeps, photoKey: string, outcome: CheckResult): Promise<VisitPhotoOutcome> {
	try {
		if (outcome.status === 'rejected') {
			// Unsafe always rejects its own upload, even over an approval made during the check. If the row has
			// moved on to another key, no row references this one and deleting its objects is still right, but the
			// visitor is told the photo was replaced or removed rather than given a verdict on a photo no longer shown.
			const reason = outcome.reason ?? MESSAGES.rejected;
			const marked = await markVisitPhotoRejected(deps.db, photoKey, reason, 'any');
			await tryDeletePhotos(deps.bucket, photoKey);
			return { status: 'rejected', message: marked ? reason : REPLACED };
		}
		if (await applyVisitVerdict(deps.db, photoKey, outcome.status, outcome.reason)) {
			return { status: outcome.status, message: outcome.reason ?? MESSAGES[outcome.status] };
		}
		// Someone decided first (an admin, a newer upload, a removal or a ban): their decision stands.
		const current = await getVisitByPhotoKey(deps.db, photoKey);
		if (!current?.photoStatus) return { status: 'rejected', message: REPLACED };
		return { status: current.photoStatus, message: MESSAGES[current.photoStatus] };
	} catch (error) {
		console.error('Could not record the moderation result', error);
		return { status: 'pending', message: MESSAGES.pending };
	}
}

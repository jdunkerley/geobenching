import { applyModeration, getBench, insertBench, setBenchStatus } from './benches';
import { sanitiseJpeg } from './jpeg';
import { checkImages } from './moderation/check';
import { checkText } from './moderation/text';
import { deletePhotos, putPhoto } from './photos';
import { releaseUpload, reserveUpload } from './ratelimit';
import type { ModerationStatus, Moderator, TextChecker, User } from './types';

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
	textChecker: TextChecker;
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
	| { kind: 'created'; benchId: string; status: ModerationStatus; message: string }
	| { kind: 'error'; httpStatus: 400 | 403 | 429 | 500; message: string; resetAt?: number };

const NO_ACCOUNT: UploadResult = { kind: 'error', httpStatus: 403, message: 'Your account cannot add benches.' };
const NOT_SAVED: UploadResult = { kind: 'error', httpStatus: 500, message: 'The photo could not be saved. Please try again.' };

const roundCoordinate = (degrees: number) => Math.round(degrees * 100_000) / 100_000;

const bad = (message: string): UploadResult => ({ kind: 'error', httpStatus: 400, message });

const MESSAGES: Record<ModerationStatus, string> = {
	published: 'Your bench is on the map.',
	pending: 'Your bench is waiting for review.',
	rejected: 'Your photo was not accepted.'
};

/** Shown when the note breaks the text rules. Nothing has been stored, so the person can reword it and send again. */
export const NOTE_REFUSED = {
	offensive: 'Please reword your note. It looks like it contains language we do not allow on the map.',
	contactDetails: 'Please take out any email address, phone number, link, social media handle or home address from your note.'
} as const;
const NOTE_UNCHECKED = 'The note could not be checked automatically, so it is waiting for review.';

/** An admin marked the bench gone while its check was still running. Practically unreachable, but typed. */
const GONE_MESSAGE = 'This bench is no longer on the map.';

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

	// The note is checked before a slot is taken or anything is stored, so a refused note costs the person nothing.
	const noteCheck = note ? await checkText(deps.textChecker, note) : 'ok';
	if (noteCheck === 'offensive' || noteCheck === 'contactDetails') return bad(NOTE_REFUSED[noteCheck]);

	// The slot is taken before any storage or AI work, so parallel uploads cannot exceed the limit.
	// If it cannot be taken (limit reached, or the write failed) nothing else happens.
	let slot: Awaited<ReturnType<typeof reserveUpload>>;
	try {
		slot = await reserveUpload(deps.db, user.id, now);
	} catch (error) {
		console.error('Could not reserve an upload slot', error);
		return NOT_SAVED;
	}
	if (!slot.ok) {
		// The account was deleted after this request was authenticated: stop before storing anything.
		if (slot.reason === 'no_owner') return NO_ACCOUNT;
		return { kind: 'error', httpStatus: 429, message: 'You have reached the daily upload limit.', resetAt: slot.resetAt };
	}
	const slotId = slot.id;

	// 5 decimal places is about 1 m: enough to find the bench, without publishing device precision.
	const lat = roundCoordinate(input.lat);
	const lng = roundCoordinate(input.lng);
	const benchId = crypto.randomUUID();
	const photoKey = crypto.randomUUID();

	/** Undoes a failed upload: the photos go and the slot is given back, so only uploads that created a bench count. */
	const abandon = async (result: UploadResult): Promise<UploadResult> => {
		await deletePhotos(deps.bucket, photoKey).catch((cleanupError) => console.error('Could not delete photos', cleanupError));
		await releaseUpload(deps.db, slotId).catch((cleanupError) => console.error('Could not release upload slot', cleanupError));
		return result;
	};

	try {
		await putPhoto(deps.bucket, photoKey, 'main', main.bytes);
		await putPhoto(deps.bucket, photoKey, 'thumb', thumb.bytes);
	} catch (error) {
		console.error('Could not save photos', error);
		return abandon(NOT_SAVED);
	}

	try {
		const inserted = await insertBench(deps.db, { id: benchId, userId: user.id, lat, lng, note, photoKey, now });
		if (!inserted) return abandon(NO_ACCOUNT);
	} catch (error) {
		console.error('Could not insert bench', error);
		return abandon(NOT_SAVED);
	}

	const imageOutcome = await checkImages(deps.moderator, main.bytes, thumb.bytes);
	// A note the AI could not check never goes public without a person looking at it, and the reason says so even when
	// the photo is held too. A rejected photo stays rejected.
	const outcome =
		noteCheck !== 'unchecked' || imageOutcome.status === 'rejected'
			? imageOutcome
			: imageOutcome.status === 'published'
				? { status: 'pending' as const, reason: NOTE_UNCHECKED }
				: { status: imageOutcome.status, reason: [imageOutcome.reason, NOTE_UNCHECKED].filter(Boolean).join(' ') };

	if (outcome.status === 'rejected') {
		// An unsafe verdict always wins, even over a decision made while the check was running.
		await setBenchStatus(deps.db, benchId, 'rejected', outcome.reason);
		try {
			await deletePhotos(deps.bucket, photoKey);
		} catch (error) {
			console.error('Could not delete rejected photos', error);
		}
		return { kind: 'created', benchId, status: 'rejected', message: outcome.reason ?? MESSAGES.rejected };
	}

	if (await applyModeration(deps.db, benchId, outcome.status, outcome.reason)) {
		return { kind: 'created', benchId, status: outcome.status, message: outcome.reason ?? MESSAGES[outcome.status] };
	}

	// Someone decided while the check was running (an admin, a ban, or the owner deleted it): their decision stands.
	const current = (await getBench(deps.db, benchId))?.status ?? 'rejected';
	if (current === 'gone') return { kind: 'created', benchId, status: 'rejected', message: GONE_MESSAGE };
	return { kind: 'created', benchId, status: current, message: MESSAGES[current] };
}

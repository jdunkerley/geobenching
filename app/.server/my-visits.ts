import { canViewPhoto } from './access';
import type { BenchStatus, User, VisitPhotoStatus } from './types';
import { listVisitsByUser } from './visits';

export interface MyVisitRow {
	benchId: string;
	/** Only when the user may see the bench. */
	note: string | null;
	benchStatus: BenchStatus;
	/** Only when the user may see the bench photo; otherwise the row shows "No longer on the map". */
	benchPhotoKey: string | null;
	month: string;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

/** The signed-in user's visits for /me. Never sends the photo key or note of a bench the user may not view. */
export async function listMyVisits(db: D1Database, user: User): Promise<MyVisitRow[]> {
	const visits = await listVisitsByUser(db, user.id);
	return visits.map((v) => {
		const visible = canViewPhoto({ status: v.benchStatus, userId: v.benchOwnerId }, user);
		return {
			benchId: v.benchId,
			note: visible ? v.benchNote : null,
			benchStatus: v.benchStatus,
			benchPhotoKey: visible ? v.benchPhotoKey : null,
			month: v.month,
			photoKey: v.photoKey,
			photoStatus: v.photoStatus,
			moderationReason: v.moderationReason
		};
	});
}

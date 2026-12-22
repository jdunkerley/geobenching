export type Role = 'user' | 'admin';

export interface User {
	id: string;
	displayName: string;
	role: Role;
	banned: boolean;
}

/** `gone` is set only by an admin, for a bench that is no longer there. It leaves the map but keeps its photos. */
export type BenchStatus = 'pending' | 'published' | 'rejected' | 'gone';
/** What the automated check or an admin can decide about one uploaded photo. Never `gone`. */
export type ModerationStatus = 'pending' | 'published' | 'rejected';
export type VisitPhotoStatus = ModerationStatus;
export type PhotoSize = 'main' | 'thumb';

export interface Bench {
	id: string;
	userId: string;
	lat: number;
	lng: number;
	note: string | null;
	photoKey: string;
	status: BenchStatus;
	moderationReason: string | null;
	createdAt: number;
}

export interface Verdict {
	isBench: boolean;
	unsafe: boolean;
	hasPeopleOrPlates: boolean;
}

export interface Moderator {
	moderate(jpeg: Uint8Array): Promise<Verdict>;
}

export interface Visit {
	benchId: string;
	userId: string;
	visitedAt: number;
	photoKey: string | null;
	photoStatus: VisitPhotoStatus | null;
	moderationReason: string | null;
}

/** What the text check says about a bench note or a display name. */
export interface TextVerdict {
	/** Swearing, crude or sexual language, insults, hate, threats or anything else unsuitable for a family audience. */
	offensive: boolean;
	/** An email address, phone number, web link, social media handle or home address. */
	contactDetails: boolean;
}

export interface TextChecker {
	checkText(text: string): Promise<TextVerdict>;
}

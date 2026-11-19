export type Role = 'user' | 'admin';

export interface User {
	id: string;
	displayName: string;
	role: Role;
	banned: boolean;
}

export type BenchStatus = 'pending' | 'published' | 'rejected';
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

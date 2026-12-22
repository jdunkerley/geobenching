import type { ModerationStatus, Verdict } from '../types';

/** Merges the verdicts for the main image and the thumbnail: any unsafe or people/plates flag wins, and both must be a bench. */
export function combineVerdicts(a: Verdict, b: Verdict): Verdict {
	return {
		isBench: a.isBench && b.isBench,
		unsafe: a.unsafe || b.unsafe,
		hasPeopleOrPlates: a.hasPeopleOrPlates || b.hasPeopleOrPlates
	};
}

export function decide(v: Verdict): { status: ModerationStatus; reason: string | null } {
	if (v.unsafe) {
		return { status: 'rejected', reason: 'The photo appears to contain inappropriate content.' };
	}
	if (!v.isBench) {
		return { status: 'pending', reason: 'We could not see a bench in the photo, so it is waiting for review.' };
	}
	if (v.hasPeopleOrPlates) {
		return { status: 'pending', reason: 'The photo may show people or number plates, so it is waiting for review.' };
	}
	return { status: 'published', reason: null };
}

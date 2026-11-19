import type { BenchStatus, Verdict } from '../types';

export function decide(v: Verdict): { status: BenchStatus; reason: string | null } {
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

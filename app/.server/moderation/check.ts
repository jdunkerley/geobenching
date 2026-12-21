import type { ModerationStatus, Moderator, Verdict } from '../types';
import { combineVerdicts, decide } from './decide';

export interface CheckResult {
	status: ModerationStatus;
	reason: string | null;
}

/**
 * Checks both images of one upload, bench or visit photo. Any unsafe verdict rejects, even if the other check
 * failed. Otherwise a failed check holds the photo for review, and only two clean verdicts publish it.
 */
export async function checkImages(moderator: Moderator, main: Uint8Array, thumb: Uint8Array): Promise<CheckResult> {
	const settled = await Promise.allSettled([moderator.moderate(main), moderator.moderate(thumb)]);
	const verdicts: Verdict[] = [];
	for (const result of settled) {
		if (result.status === 'fulfilled') verdicts.push(result.value);
		else console.error('Moderation failed', result.reason);
	}
	const unsafe = verdicts.find((v) => v.unsafe);
	if (unsafe) return decide(unsafe);
	const [first, second] = verdicts;
	if (!first || !second) {
		return { status: 'pending', reason: 'The automated check was unavailable, so it is waiting for review.' };
	}
	return decide(combineVerdicts(first, second));
}

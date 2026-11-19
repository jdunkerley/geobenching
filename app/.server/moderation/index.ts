import type { Moderator } from '../types';
import { CLEAN, FakeModerator } from './fake';
import { WorkersAiModerator } from './workers-ai';

/**
 * FAKE_MODERATION=1 is set only in .dev.vars for local development. A production build ignores it,
 * so a stray variable can never publish uploads unchecked.
 */
export function getModerator(
	env: { AI: Ai; FAKE_MODERATION?: string },
	isProduction: boolean = import.meta.env.PROD
): Moderator {
	return env.FAKE_MODERATION === '1' && !isProduction ? new FakeModerator(CLEAN) : new WorkersAiModerator(env.AI);
}

import type { Moderator } from '../types';
import { CLEAN, FakeModerator } from './fake';
import { WorkersAiModerator } from './workers-ai';

/** FAKE_MODERATION=1 is set only in .dev.vars for local development. Never set it in production. */
export function getModerator(env: { AI: Ai; FAKE_MODERATION?: string }): Moderator {
	return env.FAKE_MODERATION === '1' ? new FakeModerator(CLEAN) : new WorkersAiModerator(env.AI);
}

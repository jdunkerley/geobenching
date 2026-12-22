import type { Moderator, TextChecker } from '../types';
import { CLEAN, FakeModerator, FakeTextChecker } from './fake';
import { WorkersAiModerator } from './workers-ai';
import { WorkersAiTextChecker } from './workers-ai-text';

type ModerationEnv = { AI: Ai; FAKE_MODERATION?: string };

/**
 * FAKE_MODERATION=1 is set only in .dev.vars for local development. A production build ignores it,
 * so a stray variable can never publish uploads unchecked.
 */
const fakeAllowed = (env: ModerationEnv, isProduction: boolean) => env.FAKE_MODERATION === '1' && !isProduction;

export function getModerator(env: ModerationEnv, isProduction: boolean = import.meta.env.PROD): Moderator {
	return fakeAllowed(env, isProduction) ? new FakeModerator(CLEAN) : new WorkersAiModerator(env.AI);
}

/** With FAKE_MODERATION=1 in development, text passes the AI check, but the fixed rules in checkText still apply. */
export function getTextChecker(env: ModerationEnv, isProduction: boolean = import.meta.env.PROD): TextChecker {
	return fakeAllowed(env, isProduction) ? new FakeTextChecker() : new WorkersAiTextChecker(env.AI);
}

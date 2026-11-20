import { describe, expect, it } from 'vitest';
import { getModerator } from '../app/.server/moderation';
import { FakeModerator } from '../app/.server/moderation/fake';
import { WorkersAiModerator } from '../app/.server/moderation/workers-ai';

const AI = {} as Ai;

describe('getModerator', () => {
	it('uses the fake moderator only when FAKE_MODERATION is 1 in a development build', () => {
		expect(getModerator({ AI, FAKE_MODERATION: '1' }, false)).toBeInstanceOf(FakeModerator);
		expect(getModerator({ AI }, false)).toBeInstanceOf(WorkersAiModerator);
		expect(getModerator({ AI, FAKE_MODERATION: 'true' }, false)).toBeInstanceOf(WorkersAiModerator);
	});

	it('never uses the fake moderator in a production build', () => {
		expect(getModerator({ AI, FAKE_MODERATION: '1' }, true)).toBeInstanceOf(WorkersAiModerator);
		expect(getModerator({ AI }, true)).toBeInstanceOf(WorkersAiModerator);
	});
});

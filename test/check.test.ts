import { describe, expect, it, vi } from 'vitest';
import { checkImages } from '../app/.server/moderation/check';
import { CLEAN } from '../app/.server/moderation/fake';
import type { Moderator, Verdict } from '../app/.server/types';

const main = new Uint8Array([1]);
const thumb = new Uint8Array([2]);

/** Answers the main image and the thumbnail separately. */
const split = (forMain: Verdict | Error, forThumb: Verdict | Error): Moderator => ({
	async moderate(jpeg: Uint8Array) {
		const answer = jpeg === main ? forMain : forThumb;
		if (answer instanceof Error) throw answer;
		return answer;
	}
});

const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
	const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
	try {
		return await fn();
	} finally {
		spy.mockRestore();
	}
};

describe('checkImages', () => {
	it('publishes only when both images are clean', async () => {
		expect(await checkImages(split(CLEAN, CLEAN), main, thumb)).toEqual({ status: 'published', reason: null });
	});

	it('holds when either image is not clearly a bench or may show people', async () => {
		expect((await checkImages(split(CLEAN, { ...CLEAN, isBench: false }), main, thumb)).status).toBe('pending');
		expect((await checkImages(split({ ...CLEAN, hasPeopleOrPlates: true }, CLEAN), main, thumb)).status).toBe('pending');
	});

	it('rejects when either image is unsafe, even if the other check failed', async () => {
		const result = await quietly(() => checkImages(split(new Error('down'), { ...CLEAN, unsafe: true }), main, thumb));
		expect(result.status).toBe('rejected');
	});

	it('holds for review when a check failed and nothing came back unsafe', async () => {
		const result = await quietly(() => checkImages(split(CLEAN, new Error('down')), main, thumb));
		expect(result).toEqual({ status: 'pending', reason: expect.stringMatching(/unavailable/) });
	});
});

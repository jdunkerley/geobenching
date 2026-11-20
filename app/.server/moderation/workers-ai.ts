import type { Moderator, Verdict } from '../types';
import { toBase64 } from './base64';
import { parseVerdict } from './parse';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
// Measured on the live model: full-size photos took 40 to 65 seconds, thumbnails 8 to 22.
const TIMEOUT_MS = 60_000;

const PROMPT =
	'You check photos submitted to a public map of outdoor benches. Reply with JSON only, with three booleans: ' +
	'"isBench" (a bench or similar public seat is the main subject), ' +
	'"unsafe" (nudity, sexual content, violence, gore, hateful symbols or anything unsuitable for a general audience), ' +
	'"hasPeopleOrPlates" (a recognisable human face or a readable vehicle number plate is visible).';

const SCHEMA = {
	type: 'object',
	properties: {
		isBench: { type: 'boolean' },
		unsafe: { type: 'boolean' },
		hasPeopleOrPlates: { type: 'boolean' }
	},
	required: ['isBench', 'unsafe', 'hasPeopleOrPlates']
};

export class WorkersAiModerator implements Moderator {
	constructor(private ai: Ai) {}

	async moderate(jpeg: Uint8Array): Promise<Verdict> {
		const dataUrl = `data:image/jpeg;base64,${toBase64(jpeg)}`;
		const request = this.ai.run(
			MODEL as Parameters<Ai['run']>[0],
			{
				messages: [
					{ role: 'system', content: PROMPT },
					{
						role: 'user',
						content: [
							{ type: 'text', text: 'Assess this photo.' },
							{ type: 'image_url', image_url: { url: dataUrl } }
						]
					}
				],
				response_format: { type: 'json_schema', json_schema: SCHEMA },
				max_tokens: 100,
				temperature: 0
			} as never
		);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error('Moderation timed out')), TIMEOUT_MS);
		});
		try {
			const result = (await Promise.race([request, timeout])) as { response?: unknown };
			return parseVerdict(result.response);
		} finally {
			clearTimeout(timer);
		}
	}
}

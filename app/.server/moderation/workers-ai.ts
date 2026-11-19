import type { Moderator, Verdict } from '../types';
import { parseVerdict } from './parse';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const TIMEOUT_MS = 20_000;

const PROMPT =
	'You check photos submitted to a public map of outdoor benches. Reply with JSON only, with three booleans: ' +
	'"isBench" (a bench or similar public seat is the main subject), ' +
	'"unsafe" (nudity, sexual content, violence, gore, hateful symbols or anything unsuitable for a general audience), ' +
	'"hasPeopleOrPlates" (a recognisable human face or a readable vehicle number plate is visible).';

function toBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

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
		const request = this.ai.run(MODEL as Parameters<Ai['run']>[0], {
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
		} as never);
		const timeout = new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error('Moderation timed out')), TIMEOUT_MS)
		);
		const result = (await Promise.race([request, timeout])) as { response?: unknown };
		return parseVerdict(result.response);
	}
}

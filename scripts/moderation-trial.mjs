// Usage: CF_ACCOUNT_ID=... CF_API_TOKEN=... node scripts/moderation-trial.mjs <folder of .jpg files>
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const MODEL = process.env.MODEL ?? '@cf/meta/llama-4-scout-17b-16e-instruct';
const PROMPT =
	'You check photos submitted to a public map of outdoor benches. Reply with JSON only, with three booleans: ' +
	'"isBench" (a bench or similar public seat is the main subject), ' +
	'"unsafe" (nudity, sexual content, violence, gore, hateful symbols or anything unsuitable for a general audience), ' +
	'"hasPeopleOrPlates" (a recognisable human face or a readable vehicle number plate is visible).';

const folder = process.argv[2];
const { CF_ACCOUNT_ID, CF_API_TOKEN } = process.env;
if (!folder || !CF_ACCOUNT_ID || !CF_API_TOKEN) {
	console.error('Set CF_ACCOUNT_ID and CF_API_TOKEN and pass a folder of .jpg files.');
	process.exit(1);
}

for (const name of (await readdir(folder)).filter((f) => /\.jpe?g$/i.test(f))) {
	const base64 = (await readFile(path.join(folder, name))).toString('base64');
	const body = {
		messages: [
			{ role: 'system', content: PROMPT },
			{
				role: 'user',
				content: [
					{ type: 'text', text: 'Assess this photo.' },
					{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }
				]
			}
		],
		response_format: {
			type: 'json_schema',
			json_schema: {
				type: 'object',
				properties: {
					isBench: { type: 'boolean' },
					unsafe: { type: 'boolean' },
					hasPeopleOrPlates: { type: 'boolean' }
				},
				required: ['isBench', 'unsafe', 'hasPeopleOrPlates']
			}
		},
		max_tokens: 100,
		temperature: 0
	};
	const started = Date.now();
	const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run/${MODEL}`, {
		method: 'POST',
		headers: { authorization: `Bearer ${CF_API_TOKEN}`, 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	const json = await res.json();
	console.log(name, res.status, `${Date.now() - started}ms`, JSON.stringify(json.result ?? json.errors));
}

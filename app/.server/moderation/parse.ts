import type { TextVerdict, Verdict } from '../types';

/** The model's reply as an object: either already parsed, or the first JSON object in its text. */
function toObject(raw: unknown): Record<string, unknown> {
	let value: unknown = raw;
	if (typeof raw === 'string') {
		const start = raw.indexOf('{');
		const end = raw.lastIndexOf('}');
		if (start === -1 || end <= start) throw new Error('Moderation reply contained no JSON object');
		value = JSON.parse(raw.slice(start, end + 1));
	}
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('Moderation reply was not an object');
	}
	return value as Record<string, unknown>;
}

function wholeJson(raw: string): unknown {
	const body = raw
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/, '');
	if (!body.startsWith('{') || !body.endsWith('}')) throw new Error('Text check reply was not only a JSON object');
	return JSON.parse(body);
}

export function parseVerdict(raw: unknown): Verdict {
	const v = toObject(raw);
	for (const key of ['isBench', 'unsafe', 'hasPeopleOrPlates'] as const) {
		if (typeof v[key] !== 'boolean') throw new Error(`Moderation reply is missing boolean "${key}"`);
	}
	return {
		isBench: v.isBench as boolean,
		unsafe: v.unsafe as boolean,
		hasPeopleOrPlates: v.hasPeopleOrPlates as boolean
	};
}

/**
 * Stricter than parseVerdict: a text reply must be nothing but the JSON object (a code fence around it is allowed). A
 * reply that explains it cannot judge the text and then shows an example object must not count as a clean verdict.
 */
export function parseTextVerdict(raw: unknown): TextVerdict {
	const v = toObject(typeof raw === 'string' ? wholeJson(raw) : raw);
	for (const key of ['offensive', 'contactDetails'] as const) {
		if (typeof v[key] !== 'boolean') throw new Error(`Text check reply is missing boolean "${key}"`);
	}
	return { offensive: v.offensive as boolean, contactDetails: v.contactDetails as boolean };
}

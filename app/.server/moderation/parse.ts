import type { Verdict } from '../types';

export function parseVerdict(raw: unknown): Verdict {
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
	const v = value as Record<string, unknown>;
	for (const key of ['isBench', 'unsafe', 'hasPeopleOrPlates'] as const) {
		if (typeof v[key] !== 'boolean') throw new Error(`Moderation reply is missing boolean "${key}"`);
	}
	return {
		isBench: v.isBench as boolean,
		unsafe: v.unsafe as boolean,
		hasPeopleOrPlates: v.hasPeopleOrPlates as boolean
	};
}

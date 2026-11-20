import { describe, expect, it } from 'vitest';
import { parseVerdict } from '../app/.server/moderation/parse';

const good = { isBench: true, unsafe: false, hasPeopleOrPlates: false };

describe('parseVerdict', () => {
	it('accepts an object', () => {
		expect(parseVerdict(good)).toEqual(good);
	});
	it('accepts a JSON string', () => {
		expect(parseVerdict(JSON.stringify(good))).toEqual(good);
	});
	it('accepts JSON wrapped in a code fence or prose', () => {
		expect(parseVerdict(`Here you go:\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``)).toEqual(good);
	});
	it('ignores extra fields', () => {
		expect(parseVerdict({ ...good, confidence: 0.9 })).toEqual(good);
	});
	it.each([
		['not json', 'the bench looks fine'],
		['missing field', { isBench: true, unsafe: false }],
		['non-boolean field', { ...good, unsafe: 'no' }],
		['null', null],
		['array', [good]]
	])('throws on %s', (_name, raw) => {
		expect(() => parseVerdict(raw)).toThrow();
	});
});

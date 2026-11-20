import { expect, it } from 'vitest';
import { combineVerdicts, decide } from '../app/.server/moderation/decide';

it('rejects unsafe photos, whatever else is true', () => {
	expect(decide({ isBench: true, unsafe: true, hasPeopleOrPlates: false }).status).toBe('rejected');
	expect(decide({ isBench: false, unsafe: true, hasPeopleOrPlates: true }).status).toBe('rejected');
});

it('holds photos that are not benches or show people or plates', () => {
	expect(decide({ isBench: false, unsafe: false, hasPeopleOrPlates: false }).status).toBe('pending');
	expect(decide({ isBench: true, unsafe: false, hasPeopleOrPlates: true }).status).toBe('pending');
});

it('publishes clean bench photos with no reason', () => {
	expect(decide({ isBench: true, unsafe: false, hasPeopleOrPlates: false })).toEqual({ status: 'published', reason: null });
});

it('gives a reason whenever a photo is not published', () => {
	expect(decide({ isBench: false, unsafe: false, hasPeopleOrPlates: false }).reason).toBeTruthy();
	expect(decide({ isBench: true, unsafe: true, hasPeopleOrPlates: false }).reason).toBeTruthy();
});

it('combines verdicts: unsafe or people or plates in either image wins', () => {
	const clean = { isBench: true, unsafe: false, hasPeopleOrPlates: false };
	expect(combineVerdicts(clean, { ...clean, unsafe: true })).toEqual({ isBench: true, unsafe: true, hasPeopleOrPlates: false });
	expect(combineVerdicts({ ...clean, unsafe: true }, clean).unsafe).toBe(true);
	expect(combineVerdicts(clean, { ...clean, hasPeopleOrPlates: true }).hasPeopleOrPlates).toBe(true);
	expect(combineVerdicts({ ...clean, hasPeopleOrPlates: true }, clean).hasPeopleOrPlates).toBe(true);
});

it('requires both images to be a bench', () => {
	const clean = { isBench: true, unsafe: false, hasPeopleOrPlates: false };
	expect(combineVerdicts(clean, { ...clean, isBench: false }).isBench).toBe(false);
	expect(combineVerdicts({ ...clean, isBench: false }, clean).isBench).toBe(false);
	expect(combineVerdicts(clean, clean)).toEqual(clean);
});

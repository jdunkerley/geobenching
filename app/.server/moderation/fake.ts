import type { Moderator, Verdict } from '../types';

export const CLEAN: Verdict = { isBench: true, unsafe: false, hasPeopleOrPlates: false };

export class FakeModerator implements Moderator {
	calls = 0;
	constructor(private result: Verdict | Error) {}
	async moderate(): Promise<Verdict> {
		this.calls += 1;
		if (this.result instanceof Error) throw this.result;
		return this.result;
	}
}

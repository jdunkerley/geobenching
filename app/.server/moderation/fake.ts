import type { Moderator, TextChecker, TextVerdict, Verdict } from '../types';

export const CLEAN: Verdict = { isBench: true, unsafe: false, hasPeopleOrPlates: false };
export const CLEAN_TEXT: TextVerdict = { offensive: false, contactDetails: false };

export class FakeModerator implements Moderator {
	calls = 0;
	constructor(private result: Verdict | Error) {}
	async moderate(): Promise<Verdict> {
		this.calls += 1;
		if (this.result instanceof Error) throw this.result;
		return this.result;
	}
}

export class FakeTextChecker implements TextChecker {
	calls = 0;
	constructor(private result: TextVerdict | Error = CLEAN_TEXT) {}
	async checkText(): Promise<TextVerdict> {
		this.calls += 1;
		if (this.result instanceof Error) throw this.result;
		return this.result;
	}
}

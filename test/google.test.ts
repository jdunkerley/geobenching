import { describe, expect, it } from 'vitest';
import { isSignInConfigured } from '../app/.server/auth/google';

describe('isSignInConfigured', () => {
	it('needs both the client id and the client secret', () => {
		expect(isSignInConfigured({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' })).toBe(true);
		expect(isSignInConfigured({ GOOGLE_CLIENT_ID: 'id' })).toBe(false);
		expect(isSignInConfigured({ GOOGLE_CLIENT_SECRET: 'secret' })).toBe(false);
		expect(isSignInConfigured({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: 'secret' })).toBe(false);
		expect(isSignInConfigured({})).toBe(false);
	});
});

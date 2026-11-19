import { Google } from 'arctic';

export function googleClient(clientId: string, clientSecret: string, origin: string): Google {
	return new Google(clientId, clientSecret, `${origin}/auth/google/callback`);
}

export function isSignInConfigured(env: { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string }): boolean {
	return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

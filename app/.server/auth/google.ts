import { Google } from 'arctic';

export function googleClient(clientId: string, clientSecret: string, origin: string): Google {
	return new Google(clientId, clientSecret, `${origin}/auth/google/callback`);
}

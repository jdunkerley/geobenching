import { generateCodeVerifier, generateState } from "arctic";
import { redirect } from "react-router";
import { oauthStateCookie, oauthVerifierCookie } from "~/.server/auth/cookies";
import { googleClient, isSignInConfigured } from "~/.server/auth/google";
import { bindings } from "~/.server/guard";
import type { Route } from "./+types/auth.google";

export async function loader({ request }: Route.LoaderArgs) {
  const env = bindings();
  if (!isSignInConfigured(env))
    throw new Response("Sign-in is not configured.", { status: 500 });
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = googleClient(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    new URL(request.url).origin,
  ).createAuthorizationURL(state, verifier, ["openid", "profile"]);
  const headers = new Headers();
  headers.append("Set-Cookie", await oauthStateCookie.serialize(state));
  headers.append("Set-Cookie", await oauthVerifierCookie.serialize(verifier));
  return redirect(url.toString(), { headers });
}

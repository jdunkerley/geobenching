import { decodeIdToken } from "arctic";
import { redirect } from "react-router";
import {
  clear,
  oauthStateCookie,
  oauthVerifierCookie,
  sessionCookie,
} from "~/.server/auth/cookies";
import { googleClient, isSignInConfigured } from "~/.server/auth/google";
import { createSession } from "~/.server/auth/session";
import { upsertGoogleUser } from "~/.server/auth/users";
import { bindings } from "~/.server/guard";
import type { Route } from "./+types/auth.google.callback";

const failed = () =>
  new Response("Sign-in failed. Please try again.", { status: 400 });

export async function loader({ request }: Route.LoaderArgs) {
  const env = bindings();
  if (!isSignInConfigured(env))
    throw new Response("Sign-in is not configured.", { status: 500 });
  const url = new URL(request.url);
  // Google sends ?error=... when the user cancels or the request is refused: go back to the map.
  if (url.searchParams.has("error")) {
    const headers = new Headers();
    headers.append("Set-Cookie", await clear(oauthStateCookie));
    headers.append("Set-Cookie", await clear(oauthVerifierCookie));
    return redirect("/", { headers });
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieHeader = request.headers.get("Cookie");
  const storedState = await oauthStateCookie.parse(cookieHeader);
  const verifier = await oauthVerifierCookie.parse(cookieHeader);
  if (
    !code ||
    !state ||
    typeof storedState !== "string" ||
    typeof verifier !== "string" ||
    state !== storedState
  ) {
    throw failed();
  }

  let claims: { sub: string; given_name?: string };
  try {
    const tokens = await googleClient(
      env.GOOGLE_CLIENT_ID,
      env.GOOGLE_CLIENT_SECRET,
      url.origin,
    ).validateAuthorizationCode(code, verifier);
    claims = decodeIdToken(tokens.idToken()) as {
      sub: string;
      given_name?: string;
    };
    if (typeof claims.sub !== "string" || !claims.sub)
      throw new Error("ID token has no sub claim");
  } catch (error) {
    console.error("Google sign-in failed", error);
    throw failed();
  }

  const { user, created } = await upsertGoogleUser(
    env.DB,
    claims.sub,
    claims.given_name ?? "",
  );
  const { token, expiresAt } = await createSession(env.DB, user.id);
  const headers = new Headers();
  headers.append(
    "Set-Cookie",
    await sessionCookie.serialize(token, { expires: new Date(expiresAt) }),
  );
  headers.append("Set-Cookie", await clear(oauthStateCookie));
  headers.append("Set-Cookie", await clear(oauthVerifierCookie));
  return redirect(created ? "/me?welcome=1" : "/", { headers });
}

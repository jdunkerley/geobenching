import { redirect } from "react-router";
import { clear, sessionCookie } from "~/.server/auth/cookies";
import { invalidateSession } from "~/.server/auth/session";
import { bindings, requireSameOrigin } from "~/.server/guard";
import type { Route } from "./+types/auth.logout";

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const token = await sessionCookie.parse(request.headers.get("Cookie"));
  if (typeof token === "string" && token)
    await invalidateSession(bindings().DB, token);
  return redirect("/", {
    headers: { "Set-Cookie": await clear(sessionCookie) },
  });
}

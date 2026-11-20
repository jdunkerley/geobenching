import { bindings, requireSameOrigin, requireUser } from "~/.server/guard";
import { reportBench } from "~/.server/reports";
import type { Route } from "./+types/api.benches.report";

export async function action({ request, params, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireUser(context);
  const body = (await request.json().catch(() => null)) as {
    reason?: unknown;
  } | null;
  const reason = typeof body?.reason === "string" ? body.reason : "";
  const outcome = await reportBench(bindings().DB, params.id, user, reason);
  if (outcome === "not_found")
    return Response.json({ message: "Bench not found." }, { status: 404 });
  if (outcome === "invalid_reason") {
    return Response.json(
      { message: "Please give a reason of up to 280 characters." },
      { status: 400 },
    );
  }
  return Response.json({ outcome });
}

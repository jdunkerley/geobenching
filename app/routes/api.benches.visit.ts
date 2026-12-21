import { handleVisit } from "~/.server/bench-api";
import { bindings, currentUser } from "~/.server/guard";
import { methodNotAllowed } from "~/.server/http";
import { getModerator } from "~/.server/moderation";
import type { Route } from "./+types/api.benches.visit";

export function loader() {
  return methodNotAllowed(["POST", "DELETE"]);
}

export function action({ request, params, context }: Route.ActionArgs) {
  const env = bindings();
  return handleVisit(request, params.id, currentUser(context), {
    db: env.DB,
    bucket: env.PHOTOS,
    moderator: getModerator(env),
  });
}

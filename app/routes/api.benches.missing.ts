import { handleMissing } from "~/.server/bench-api";
import { bindings, currentUser } from "~/.server/guard";
import { methodNotAllowed } from "~/.server/http";
import type { Route } from "./+types/api.benches.missing";

export function loader() {
  return methodNotAllowed(["POST"]);
}

export function action({ request, params, context }: Route.ActionArgs) {
  return handleMissing(request, params.id, currentUser(context), bindings().DB);
}

import { handleBenchDetail } from "~/.server/bench-api";
import { bindings, currentUser } from "~/.server/guard";
import { methodNotAllowed } from "~/.server/http";
import type { Route } from "./+types/api.benches.detail";

export function loader({ request, params, context }: Route.LoaderArgs) {
  return handleBenchDetail(
    request,
    params.id,
    currentUser(context),
    bindings().DB,
  );
}

export function action() {
  return methodNotAllowed(["GET", "HEAD"]);
}

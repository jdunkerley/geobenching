import { useRouteLoaderData } from "react-router";
import type { loader } from "~/root";

/** The signed-in user, or null. Only public fields: display name and role. */
export function useUser() {
  return useRouteLoaderData<typeof loader>("root")?.user ?? null;
}

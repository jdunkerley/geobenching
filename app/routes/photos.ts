import { servePhoto } from "~/.server/access";
import { bindings, currentUser } from "~/.server/guard";
import type { Route } from "./+types/photos";

export function loader({ params, context }: Route.LoaderArgs) {
  const env = bindings();
  return servePhoto(
    env.DB,
    env.PHOTOS,
    currentUser(context),
    params.key,
    params.size,
  );
}

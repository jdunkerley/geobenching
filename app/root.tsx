import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";
import { sessionCookie } from "./.server/auth/cookies";
import { validateSession } from "./.server/auth/session";
import { nonceContext, userContext } from "./.server/context";
import { bindings } from "./.server/guard";

export const middleware: Route.MiddlewareFunction[] = [
  async ({ request, context }, next) => {
    context.set(nonceContext, crypto.randomUUID().replaceAll("-", ""));
    const token = await sessionCookie.parse(request.headers.get("Cookie"));
    const user =
      typeof token === "string" && token
        ? await validateSession(bindings().DB, token)
        : null;
    context.set(userContext, user);

    const response = await next();
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return response;
  },
];

export function loader({ context }: Route.LoaderArgs) {
  const user = context.get(userContext);
  return {
    user: user ? { displayName: user.displayName, role: user.role } : null,
    nonce: context.get(nonceContext),
  };
}

export const links: Route.LinksFunction = () => [];

export function Layout({ children }: { children: React.ReactNode }) {
  const nonce = useRouteLoaderData<typeof loader>("root")?.nonce;
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        {/* Proves domain ownership to Google for OAuth branding; Google rechecks it, so keep it. */}
        <meta
          name="google-site-verification"
          content="HkUiPdd1BO5jB6ut6SgBxFmZv7i95pTwZozb5PBCSsk"
        />
        <Meta />
        <Links nonce={nonce} />
      </head>
      <body>
        {children}
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    const fromGuard = (error.data as { message?: string } | null)?.message;
    details =
      error.status === 404
        ? "The requested page could not be found."
        : fromGuard || error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}

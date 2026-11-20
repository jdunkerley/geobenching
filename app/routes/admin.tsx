import {
  CheckIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FlagIcon,
  ShieldAlertIcon,
  UserXIcon,
  XIcon,
} from "lucide-react";
import { useFetcher } from "react-router";
import { bindings, requireAdmin, requireSameOrigin } from "~/.server/guard";
import { approveBench, banBenchOwner, rejectBench } from "~/.server/lifecycle";
import { listQueue, type QueueItem } from "~/.server/reports";
import { AppHeader } from "~/components/app-header";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardFooter, CardPanel } from "~/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import type { Route } from "./+types/admin";

export function meta() {
  return [{ title: "Review queue · GeoBenching" }];
}

export async function loader({ context }: Route.LoaderArgs) {
  requireAdmin(context);
  return { queue: await listQueue(bindings().DB) };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  requireAdmin(context);
  const env = bindings();
  const form = await request.formData();
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && value ? value : null;
  };
  const benchId = text("benchId");

  switch (text("intent")) {
    case "approve": {
      const revision = text("revision");
      if (!benchId || !revision) break;
      // False means the bench changed after this page was loaded, for example new reports arrived.
      if (!(await approveBench(env.DB, benchId, revision))) {
        return Response.json(
          {
            message:
              "This bench has changed since the page loaded. Reload and review it again.",
          },
          { status: 409 },
        );
      }
      return { ok: true };
    }
    case "reject":
      if (!benchId) break;
      await rejectBench(env.DB, env.PHOTOS, benchId);
      return { ok: true };
    case "ban":
      if (!benchId) break;
      // Anything but "banned" (bench or owner gone, or the owner is an admin) is reported as a failure.
      if ((await banBenchOwner(env.DB, env.PHOTOS, benchId)) !== "banned")
        break;
      return { ok: true };
  }
  return Response.json(
    { message: "That action could not be carried out." },
    { status: 400 },
  );
}

function QueueCard({ item }: { item: QueueItem }) {
  const fetcher = useFetcher();
  const message = (fetcher.data as { message?: string } | undefined)?.message;
  const busy = fetcher.state !== "idle";
  const send = (intent: "approve" | "reject" | "ban") =>
    fetcher.submit(
      { intent, benchId: item.id, revision: item.revision },
      { method: "post" },
    );

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <div className="relative">
          <a
            href={`/photos/${item.photoKey}/main`}
            target="_blank"
            rel="noopener"
          >
            <img
              src={`/photos/${item.photoKey}/main`}
              alt="Submitted bench"
              className="aspect-4/3 w-full rounded-xl object-cover"
            />
          </a>
          {/* The thumbnail is a separate upload and is published too, so it must be reviewed as well. */}
          <a
            href={`/photos/${item.photoKey}/thumb`}
            target="_blank"
            rel="noopener"
            className="absolute bottom-2 left-2"
          >
            <img
              src={`/photos/${item.photoKey}/thumb`}
              alt="Thumbnail as it will be published"
              className="block w-20 rounded-lg border-2 border-white bg-muted shadow-md"
            />
          </a>
        </div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">{item.note ?? "No note"}</p>
            <p className="text-muted-foreground text-sm">
              Added by {item.ownerName}
            </p>
          </div>
          <Menu>
            <MenuTrigger
              render={
                <Button aria-label="More actions" size="icon" variant="ghost" />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                variant="destructive"
                disabled={busy}
                onClick={() => send("ban")}
              >
                <UserXIcon />
                Ban {item.ownerName} and reject all their benches
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>

        {item.reportReasons.length > 0 ? (
          <Alert variant="error">
            <FlagIcon />
            <AlertTitle>
              {item.reportReasons.length === 1
                ? "Reported once"
                : `Reported ${item.reportReasons.length} times`}
            </AlertTitle>
            <AlertDescription>
              <ul className="list-disc ps-4">
                {item.reportReasons.map((reason, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: reasons are a static list with no ids and may repeat.
                  <li key={index}>{reason}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <ShieldAlertIcon />
            <AlertTitle>Held by the automated check</AlertTitle>
            <AlertDescription>
              {item.moderationReason ?? "No reason was recorded."}
            </AlertDescription>
          </Alert>
        )}
      </CardPanel>
      {message && (
        <p className="text-destructive-foreground text-sm">{message}</p>
      )}
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button
          variant="destructive-outline"
          disabled={busy}
          onClick={() => send("reject")}
        >
          <XIcon />
          Reject
        </Button>
        <Button disabled={busy} onClick={() => send("approve")}>
          <CheckIcon />
          Approve
        </Button>
      </CardFooter>
    </Card>
  );
}

export default function Admin({ loaderData }: Route.ComponentProps) {
  const { queue } = loaderData;

  return (
    <div className="min-h-dvh">
      <AppHeader title="Review queue" />
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-5">
        <p className="text-muted-foreground text-sm">
          {queue.length === 1 ? "1 bench is" : `${queue.length} benches are`}{" "}
          waiting for a decision.
        </p>

        {queue.length === 0 && (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheckIcon />
              </EmptyMedia>
              <EmptyTitle>All clear</EmptyTitle>
              <EmptyDescription>
                Nothing is waiting for review.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {queue.map((item) => (
          <QueueCard key={item.id} item={item} />
        ))}
      </main>
    </div>
  );
}

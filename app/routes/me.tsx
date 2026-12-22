import {
  CameraIcon,
  ImageOffIcon,
  MapPinIcon,
  MapPinOffIcon,
  Trash2Icon,
} from "lucide-react";
import { data, Link, redirect, useFetcher, useSubmit } from "react-router";
import { clear, sessionCookie } from "~/.server/auth/cookies";
import { setDisplayName } from "~/.server/auth/users";
import { getBench, listByUser } from "~/.server/benches";
import { bindings, requireSameOrigin, requireSignedIn } from "~/.server/guard";
import { deleteAccount, removeBench, removeVisit } from "~/.server/lifecycle";
import { getTextChecker } from "~/.server/moderation";
import { listMyVisits } from "~/.server/my-visits";
import { AppHeader } from "~/components/app-header";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "~/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Tabs, TabsList, TabsPanel, TabsTab } from "~/components/ui/tabs";
import { formatMonth } from "~/lib/format";
import type { Route } from "./+types/me";

export function meta() {
  return [{ title: "My benches · GeoBenching" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireSignedIn(context);
  const db = bindings().DB;
  const [benches, visits] = await Promise.all([
    listByUser(db, user.id),
    listMyVisits(db, user),
  ]);
  return {
    displayName: user.displayName,
    banned: user.banned,
    welcome: new URL(request.url).searchParams.has("welcome"),
    benches: benches.map((b) => ({
      id: b.id,
      note: b.note,
      status: b.status,
      reason: b.moderationReason,
      photoKey: b.status === "rejected" ? null : b.photoKey,
      added: new Date(b.createdAt).toISOString().slice(0, 10),
    })),
    visits,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = requireSignedIn(context);
  const env = bindings();
  const form = await request.formData();

  switch (form.get("intent")) {
    case "rename": {
      if (user.banned)
        return data(
          { error: "This account has been suspended." },
          { status: 403 },
        );
      const name = form.get("displayName");
      const result = await setDisplayName(
        env.DB,
        getTextChecker(env),
        user.id,
        typeof name === "string" ? name : "",
      );
      return result.ok
        ? { saved: true }
        : data({ error: result.error }, { status: 400 });
    }
    case "deleteBench": {
      const id = form.get("benchId");
      const bench = typeof id === "string" ? await getBench(env.DB, id) : null;
      if (
        !bench ||
        bench.userId !== user.id ||
        !(await removeBench(env.DB, env.PHOTOS, bench.id, user))
      ) {
        return data({ error: "Bench not found." }, { status: 404 });
      }
      return { deleted: true };
    }
    case "removeVisit": {
      // Allowed for suspended users and for any bench status, like deleting the account.
      const id = form.get("benchId");
      if (typeof id !== "string" || !id)
        return data({ error: "Visit not found." }, { status: 400 });
      await removeVisit(env.DB, env.PHOTOS, id, user.id);
      return { removed: true };
    }
    case "deleteAccount":
      await deleteAccount(env.DB, env.PHOTOS, user.id);
      return redirect("/", {
        headers: { "Set-Cookie": await clear(sessionCookie) },
      });
    default:
      return data(
        { error: "That action could not be carried out." },
        { status: 400 },
      );
  }
}

type Bench = Route.ComponentProps["loaderData"]["benches"][number];
type Visit = Route.ComponentProps["loaderData"]["visits"][number];
type Variant = "success" | "warning" | "error" | "secondary";

const STATUS: Record<Bench["status"], { label: string; variant: Variant }> = {
  published: { label: "On the map", variant: "success" },
  pending: { label: "Waiting for review", variant: "warning" },
  rejected: { label: "Not accepted", variant: "error" },
  gone: { label: "No longer there", variant: "secondary" },
};

const PHOTO_STATUS: Record<
  NonNullable<Visit["photoStatus"]>,
  { label: string; variant: Variant }
> = {
  published: { label: "Photo published", variant: "success" },
  pending: { label: "Photo waiting for review", variant: "warning" },
  rejected: { label: "Photo not accepted", variant: "error" },
};

function BenchRow({ bench }: { bench: Bench }) {
  const fetcher = useFetcher();
  const status = STATUS[bench.status];
  const failure = (fetcher.data as { error?: string } | undefined)?.error;
  return (
    <li className="flex gap-3 py-4">
      {bench.photoKey ? (
        <img
          src={`/photos/${bench.photoKey}/thumb`}
          alt=""
          className="size-20 shrink-0 rounded-xl bg-muted object-cover"
        />
      ) : (
        <div className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl bg-muted text-muted-foreground text-xs">
          <ImageOffIcon className="size-5" />
          Removed
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          <span className="text-muted-foreground text-xs">{bench.added}</span>
        </div>
        <p className="truncate font-medium text-sm">
          {bench.note ?? "No note"}
        </p>
        {bench.reason && (
          <p className="text-muted-foreground text-sm">{bench.reason}</p>
        )}
        {failure && (
          <p className="text-destructive-foreground text-sm">{failure}</p>
        )}
      </div>
      <ConfirmDialog
        trigger={
          <Button
            aria-label="Delete bench"
            size="icon"
            variant="ghost"
            disabled={fetcher.state !== "idle"}
          >
            <Trash2Icon />
          </Button>
        }
        title="Delete this bench?"
        description="The bench, its photo and the photos of everyone who visited it will be removed. This cannot be undone."
        action="Delete bench"
        onConfirm={() =>
          fetcher.submit(
            { intent: "deleteBench", benchId: bench.id },
            { method: "post" },
          )
        }
      />
    </li>
  );
}

function VisitRow({ visit }: { visit: Visit }) {
  const fetcher = useFetcher();
  const photo = visit.photoStatus ? PHOTO_STATUS[visit.photoStatus] : null;
  const failure = (fetcher.data as { error?: string } | undefined)?.error;
  return (
    <li className="flex gap-3 py-4">
      {visit.benchPhotoKey ? (
        <img
          src={`/photos/${visit.benchPhotoKey}/thumb`}
          alt=""
          className="size-20 shrink-0 rounded-xl bg-muted object-cover"
        />
      ) : (
        <div className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <MapPinOffIcon className="size-5" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {visit.benchStatus === "gone" && (
            <Badge variant="secondary">No longer there</Badge>
          )}
          {photo && <Badge variant={photo.variant}>{photo.label}</Badge>}
          <span className="text-muted-foreground text-xs">
            Visited {formatMonth(visit.month)}
          </span>
        </div>
        <p className="truncate font-medium text-sm">
          {visit.benchPhotoKey
            ? (visit.note ?? "No note")
            : "No longer on the map"}
        </p>
        {visit.photoStatus !== "published" && visit.moderationReason && (
          <p className="text-muted-foreground text-sm">
            {visit.moderationReason}
          </p>
        )}
        {failure && (
          <p className="text-destructive-foreground text-sm">{failure}</p>
        )}
      </div>
      <ConfirmDialog
        trigger={
          <Button
            aria-label="Remove visit"
            size="icon"
            variant="ghost"
            disabled={fetcher.state !== "idle"}
          >
            <Trash2Icon />
          </Button>
        }
        title="Remove this visit?"
        description="Your visit and its photo will be removed. This cannot be undone."
        action="Remove visit"
        onConfirm={() =>
          fetcher.submit(
            { intent: "removeVisit", benchId: visit.benchId },
            { method: "post" },
          )
        }
      />
    </li>
  );
}

export default function Me({ loaderData }: Route.ComponentProps) {
  const { displayName, banned, welcome, benches, visits } = loaderData;
  const rename = useFetcher();
  const submit = useSubmit();
  const renamed = rename.data as
    | { saved?: boolean; error?: string }
    | undefined;
  const renameNote = renamed?.error ?? (renamed?.saved ? "Saved." : null);

  return (
    <div className="min-h-dvh">
      <AppHeader title="My benches" />
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        {welcome && (
          <Alert variant="info">
            <AlertDescription>
              Welcome to GeoBenching. Your display name is shown publicly next
              to your benches and your visits. Change it below if you would
              like.
            </AlertDescription>
          </Alert>
        )}
        {banned && (
          <Alert variant="error">
            <AlertDescription>
              This account has been suspended. You can still remove your visits
              and delete your account below.
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Display name</CardTitle>
            <CardDescription>
              Shown publicly next to the benches you add and the benches you
              visit.
            </CardDescription>
          </CardHeader>
          <CardPanel>
            <rename.Form method="post" className="flex items-end gap-2">
              <input type="hidden" name="intent" value="rename" />
              <Field className="flex-1">
                <FieldLabel className="sr-only">Display name</FieldLabel>
                <Input
                  name="displayName"
                  defaultValue={displayName}
                  maxLength={40}
                  required
                />
                {renameNote && (
                  <FieldDescription>{renameNote}</FieldDescription>
                )}
              </Field>
              <Button
                type="submit"
                variant="outline"
                disabled={rename.state !== "idle"}
                className={renameNote ? "mb-7" : undefined}
              >
                Save
              </Button>
            </rename.Form>
          </CardPanel>
        </Card>

        <Tabs defaultValue="added">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList aria-label="Bench history">
              <TabsTab value="added">
                Added{" "}
                <span className="text-muted-foreground">{benches.length}</span>
              </TabsTab>
              <TabsTab value="visited">
                Visited{" "}
                <span className="text-muted-foreground">{visits.length}</span>
              </TabsTab>
            </TabsList>
            <Button size="sm" render={<Link to="/add" />}>
              <CameraIcon />
              Add a bench
            </Button>
          </div>
          <TabsPanel
            value="added"
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-transparent focus-visible:outline-solid focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
          >
            {benches.length === 0 ? (
              <Empty className="py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CameraIcon />
                  </EmptyMedia>
                  <EmptyTitle>No benches yet</EmptyTitle>
                  <EmptyDescription>
                    Find a good one and add it to the map.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button render={<Link to="/add" />}>
                    Add your first bench
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <ul className="divide-y">
                {benches.map((bench) => (
                  <BenchRow key={bench.id} bench={bench} />
                ))}
              </ul>
            )}
          </TabsPanel>
          <TabsPanel
            value="visited"
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-transparent focus-visible:outline-solid focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
          >
            {visits.length === 0 ? (
              <Empty className="py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MapPinIcon />
                  </EmptyMedia>
                  <EmptyTitle>No visits yet</EmptyTitle>
                  <EmptyDescription>
                    Open a bench on the map and tap "I've been here".
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button render={<Link to="/" />}>Open the map</Button>
                </EmptyContent>
              </Empty>
            ) : (
              <ul className="divide-y">
                {visits.map((visit) => (
                  <VisitRow key={visit.benchId} visit={visit} />
                ))}
              </ul>
            )}
          </TabsPanel>
        </Tabs>

        <Card>
          <CardHeader>
            <CardTitle>Delete account</CardTitle>
            <CardDescription>
              Removes your account, all your benches, all your visits and all
              your photos.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <ConfirmDialog
              trigger={
                <Button variant="destructive-outline">Delete my account</Button>
              }
              title="Delete your account?"
              description="Your account, all your benches, all your visits and all your photos will be deleted. This cannot be undone."
              action="Delete account"
              onConfirm={() =>
                submit({ intent: "deleteAccount" }, { method: "post" })
              }
            />
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}

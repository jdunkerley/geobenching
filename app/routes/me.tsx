import { CameraIcon, ImageOffIcon, Trash2Icon } from "lucide-react";
import { data, Link, redirect, useFetcher, useSubmit } from "react-router";
import { clear, sessionCookie } from "~/.server/auth/cookies";
import { setDisplayName } from "~/.server/auth/users";
import { getBench, listByUser } from "~/.server/benches";
import { bindings, requireSameOrigin, requireSignedIn } from "~/.server/guard";
import { deleteAccount, removeBench } from "~/.server/lifecycle";
import { AppHeader } from "~/components/app-header";
import { Alert, AlertDescription } from "~/components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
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
import type { Route } from "./+types/me";

export function meta() {
  return [{ title: "My benches · GeoBenching" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireSignedIn(context);
  const benches = await listByUser(bindings().DB, user.id);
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

const STATUS: Record<
  Bench["status"],
  {
    label: string;
    variant: "success" | "warning" | "error" | "secondary";
  }
> = {
  published: { label: "On the map", variant: "success" },
  pending: { label: "Waiting for review", variant: "warning" },
  rejected: { label: "Not accepted", variant: "error" },
  gone: { label: "No longer there", variant: "secondary" },
};

function ConfirmDelete({
  trigger,
  title,
  description,
  action,
  onConfirm,
}: {
  trigger: React.ReactElement;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            Cancel
          </AlertDialogClose>
          <AlertDialogClose
            render={<Button variant="destructive" />}
            onClick={onConfirm}
          >
            {action}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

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
      <ConfirmDelete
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
        description="The bench and its photo will be removed from the map. This cannot be undone."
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

export default function Me({ loaderData }: Route.ComponentProps) {
  const { displayName, banned, welcome, benches } = loaderData;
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
              to your benches. Change it below if you would like.
            </AlertDescription>
          </Alert>
        )}
        {banned && (
          <Alert variant="error">
            <AlertDescription>
              This account has been suspended. You can still delete it below.
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Display name</CardTitle>
            <CardDescription>
              Shown publicly next to the benches you add.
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

        <section>
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold text-lg">
              Benches{" "}
              <span className="font-normal text-muted-foreground">
                {benches.length}
              </span>
            </h2>
            <Button size="sm" render={<Link to="/add" />}>
              <CameraIcon />
              Add a bench
            </Button>
          </div>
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
        </section>

        <Card>
          <CardHeader>
            <CardTitle>Delete account</CardTitle>
            <CardDescription>
              Removes your account, all your benches and all your photos.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <ConfirmDelete
              trigger={
                <Button variant="destructive-outline">Delete my account</Button>
              }
              title="Delete your account?"
              description="Your account, all your benches and all your photos will be deleted. This cannot be undone."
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

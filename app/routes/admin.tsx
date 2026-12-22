import {
  CheckIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FlagIcon,
  MailIcon,
  MapPinOffIcon,
  ShieldAlertIcon,
  Trash2Icon,
  UserXIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Link, useFetcher } from "react-router";
import {
  type ContactMessage,
  deleteMessage,
  LIST_LIMIT,
  listMessages,
} from "~/.server/contact";
import { bindings, requireAdmin, requireSameOrigin } from "~/.server/guard";
import {
  approveBench,
  approveVisitPhoto,
  banBenchOwner,
  banVisitor,
  rejectBench,
  rejectVisitPhoto,
  removeVisitPhoto,
} from "~/.server/lifecycle";
import {
  clearMissingFlags,
  type FlaggedBench,
  listFlaggedBenches,
  markGone,
} from "~/.server/missing";
import { listQueue, type QueueItem } from "~/.server/reports";
import {
  type HeldVisitPhoto,
  listHeldVisitPhotos,
  listPublishedVisitPhotosOfQueuedBenches,
  type QueuedBenchVisitPhoto,
} from "~/.server/visits";
import { AppHeader } from "~/components/app-header";
import { ConfirmDialog } from "~/components/confirm-dialog";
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
import { formatMonth } from "~/lib/format";
import type { Route } from "./+types/admin";

export function meta() {
  return [{ title: "Review queue · GeoBenching" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  requireAdmin(context);
  const db = bindings().DB;
  const requested = Number(new URL(request.url).searchParams.get("messages"));
  const messagePage =
    Number.isInteger(requested) && requested > 0 ? requested - 1 : 0;
  const [queue, heldPhotos, flagged, queuedVisitPhotos, inbox] =
    await Promise.all([
      listQueue(db),
      listHeldVisitPhotos(db),
      listFlaggedBenches(db),
      listPublishedVisitPhotosOfQueuedBenches(db),
      listMessages(db, Date.now(), messagePage),
    ]);
  return {
    queue,
    heldPhotos,
    flagged,
    queuedVisitPhotos,
    messages: inbox.messages,
    messageTotal: inbox.total,
    messagePage,
    messagePages: Math.max(1, Math.ceil(inbox.total / LIST_LIMIT)),
  };
}

/** Returned when what the admin saw has changed since the page loaded. */
const stale = () =>
  Response.json(
    {
      message:
        "This has changed since the page loaded. Reload and review it again.",
    },
    { status: 409 },
  );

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
  const photoKey = text("photoKey");
  const revision = text("revision");

  switch (text("intent")) {
    case "approve": {
      if (!benchId || !revision) break;
      // False means the bench changed after this page was loaded, for example new reports arrived.
      if (!(await approveBench(env.DB, benchId, revision))) return stale();
      return { ok: true };
    }
    case "reject":
      if (!benchId || !revision) break;
      // False means the bench changed after this page was loaded: it left the queue (approved, rejected or marked
      // gone), or left and came back with new reports.
      return (await rejectBench(env.DB, env.PHOTOS, benchId, revision))
        ? { ok: true }
        : stale();
    case "ban":
      if (!benchId) break;
      // Anything but "banned" (bench or owner gone, or the owner is an admin) is reported as a failure.
      if ((await banBenchOwner(env.DB, env.PHOTOS, benchId)) !== "banned")
        break;
      return { ok: true };
    case "approveVisitPhoto":
      if (!photoKey) break;
      return (await approveVisitPhoto(env.DB, photoKey))
        ? { ok: true }
        : stale();
    case "rejectVisitPhoto":
      if (!photoKey) break;
      return (await rejectVisitPhoto(env.DB, env.PHOTOS, photoKey))
        ? { ok: true }
        : stale();
    case "removeVisitPhoto":
      if (!photoKey) break;
      return (await removeVisitPhoto(env.DB, env.PHOTOS, photoKey))
        ? { ok: true }
        : stale();
    case "banVisitor": {
      if (!photoKey) break;
      const result = await banVisitor(env.DB, env.PHOTOS, photoKey);
      // The held photo was approved, replaced or removed after the page loaded: nobody is banned.
      if (result === "stale") return stale();
      // The visitor is an admin.
      if (result !== "banned") break;
      return { ok: true };
    }
    case "markGone":
      if (!benchId || !revision) break;
      // goneBenchId confirms which bench this request actually marked gone (Task 6 links to it).
      return (await markGone(env.DB, benchId, revision))
        ? { ok: true, goneBenchId: benchId }
        : stale();
    case "clearMissing":
      if (!benchId || !revision) break;
      return (await clearMissingFlags(env.DB, benchId, revision))
        ? { ok: true }
        : stale();
    case "deleteMessage": {
      const messageId = text("messageId");
      if (!messageId) break;
      // Deleting twice, or from a second tab, is harmless: the message is gone either way.
      await deleteMessage(env.DB, messageId);
      return { ok: true };
    }
  }
  return Response.json(
    { message: "That action could not be carried out." },
    { status: 400 },
  );
}

/** The main photo with the thumbnail inset: the thumbnail is a separate upload and is published too, so it is reviewed as well. */
function PhotoPair({ photoKey, alt }: { photoKey: string; alt: string }) {
  return (
    <div className="relative">
      <a href={`/photos/${photoKey}/main`} target="_blank" rel="noopener">
        <img
          src={`/photos/${photoKey}/main`}
          alt={alt}
          className="aspect-4/3 w-full rounded-xl bg-muted object-contain"
        />
      </a>
      <a
        href={`/photos/${photoKey}/thumb`}
        target="_blank"
        rel="noopener"
        className="absolute bottom-2 left-2"
      >
        <img
          src={`/photos/${photoKey}/thumb`}
          alt="Thumbnail as it will be published"
          className="block w-20 rounded-lg border-2 border-white bg-muted shadow-md"
        />
      </a>
    </div>
  );
}

const messageOf = (data: unknown) =>
  (data as { message?: string } | undefined)?.message;

/**
 * Where an action's error appears. It is rendered before any message arrives (an output element is a polite live
 * region), so screen readers announce a message such as "Reload and review it again" when it appears.
 */
function ActionMessage({
  message,
  className,
}: {
  message: string | undefined;
  className: string;
}) {
  return (
    <output className={`block text-destructive-foreground ${className}`}>
      {message}
    </output>
  );
}

/** A published visit photo on a reported bench, with "Remove photo". */
function VisitPhotoTile({ photo }: { photo: QueuedBenchVisitPhoto }) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  return (
    <li className="flex flex-col gap-1">
      <a
        href={`/photos/${photo.photoKey}/main`}
        target="_blank"
        rel="noopener"
        aria-label={`Full-size picture taken by ${photo.visitorName}, opens in a new tab`}
      >
        <img
          src={`/photos/${photo.photoKey}/thumb`}
          alt={`Taken by ${photo.visitorName}`}
          className="aspect-square w-full rounded-lg bg-muted object-cover"
        />
      </a>
      <p className="truncate text-muted-foreground text-xs">
        {photo.visitorName}
      </p>
      <ConfirmDialog
        trigger={
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={fetcher.state !== "idle"}
          >
            <Trash2Icon />
            Remove photo
          </Button>
        }
        title="Remove this photo?"
        description="The visit stays, but this photo is deleted. This cannot be undone."
        action="Remove photo"
        onConfirm={() =>
          fetcher.submit(
            { intent: "removeVisitPhoto", photoKey: photo.photoKey },
            { method: "post" },
          )
        }
      />
      <ActionMessage message={message} className="text-xs" />
    </li>
  );
}

function QueueCard({
  item,
  visitPhotos,
}: {
  item: QueueItem;
  visitPhotos: QueuedBenchVisitPhoto[];
}) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (intent: "approve" | "reject" | "ban") =>
    fetcher.submit(
      { intent, benchId: item.id, revision: item.revision },
      { method: "post" },
    );

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <PhotoPair photoKey={item.photoKey} alt="Submitted bench" />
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

        {visitPhotos.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="font-medium text-sm">Visit photos</p>
            <ul className="grid grid-cols-3 gap-2">
              {visitPhotos.map((photo) => (
                <VisitPhotoTile key={photo.photoKey} photo={photo} />
              ))}
            </ul>
          </div>
        )}
      </CardPanel>
      <ActionMessage message={message} className="text-sm" />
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

function HeldVisitPhotoCard({ item }: { item: HeldVisitPhoto }) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (
    intent: "approveVisitPhoto" | "rejectVisitPhoto" | "banVisitor",
  ) => fetcher.submit({ intent, photoKey: item.photoKey }, { method: "post" });

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <PhotoPair
          photoKey={item.photoKey}
          alt={`The bench, taken by ${item.visitorName}`}
        />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">Visit photo by {item.visitorName}</p>
            <p className="truncate text-muted-foreground text-sm">
              At {item.benchNote ?? "a bench with no note"}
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
                onClick={() => send("banVisitor")}
              >
                <UserXIcon />
                Ban {item.visitorName}, remove their visits and reject their
                benches
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
        <Alert variant="warning">
          <ShieldAlertIcon />
          <AlertTitle>Held by the automated check</AlertTitle>
          <AlertDescription>
            {item.moderationReason ??
              "No decision was recorded. The check may not have finished."}
          </AlertDescription>
        </Alert>
      </CardPanel>
      <ActionMessage message={message} className="text-sm" />
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button
          variant="destructive-outline"
          disabled={busy}
          onClick={() => send("rejectVisitPhoto")}
        >
          <XIcon />
          Reject photo
        </Button>
        <Button disabled={busy} onClick={() => send("approveVisitPhoto")}>
          <CheckIcon />
          Approve photo
        </Button>
      </CardFooter>
    </Card>
  );
}

/** Each flagged bench's fetcher has a stable key, so the page can read its response after the card has gone. */
const missingFetcherKey = (benchId: string) => `missing-${benchId}`;

function MissingCard({
  item,
  onMarkGone,
}: {
  item: FlaggedBench;
  /** Told which bench "Mark as gone" was sent for; the page then watches that fetcher's response. */
  onMarkGone: (benchId: string) => void;
}) {
  const fetcher = useFetcher({ key: missingFetcherKey(item.benchId) });
  const message = messageOf(fetcher.data);
  const busy = fetcher.state !== "idle";
  const send = (intent: "markGone" | "clearMissing") => {
    if (intent === "markGone") onMarkGone(item.benchId);
    fetcher.submit(
      { intent, benchId: item.benchId, revision: item.revision },
      { method: "post" },
    );
  };

  return (
    <Card>
      <CardPanel className="flex flex-col gap-3">
        <img
          src={`/photos/${item.photoKey}/main`}
          alt="Bench reported missing"
          className="aspect-4/3 w-full rounded-xl bg-muted object-contain"
        />
        <p className="font-medium">{item.note ?? "No note"}</p>
        <Alert variant="warning">
          <MapPinOffIcon />
          <AlertTitle>Reported missing by {item.reportCount} people</AlertTitle>
          <AlertDescription>
            {item.lastVisited
              ? `Last visited ${formatMonth(item.lastVisited)}.`
              : "Nobody has recorded a visit."}
          </AlertDescription>
        </Alert>
      </CardPanel>
      <ActionMessage message={message} className="text-sm" />
      <CardFooter className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => send("clearMissing")}
        >
          Clear flag
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={() => send("markGone")}
        >
          <MapPinOffIcon />
          Mark as gone
        </Button>
      </CardFooter>
    </Card>
  );
}

const TOPIC_TITLES: Record<ContactMessage["topic"], string> = {
  privacy: "Privacy request",
  complaint: "Complaint",
  other: "Message",
};

/**
 * The address as a mailto: recipient: each side encoded, joined by a literal @ (RFC 6068). The server only accepts
 * plain addresses, so this is belt and braces against anything that could start a query or add a recipient.
 */
function mailbox(address: string): string {
  const at = address.lastIndexOf("@");
  return `${encodeURIComponent(address.slice(0, at))}@${encodeURIComponent(address.slice(at + 1))}`;
}

/** A message from the contact form. Reply by email, then delete it: privacy requests are due within a month. */
function MessageCard({ item }: { item: ContactMessage }) {
  const fetcher = useFetcher();
  const message = messageOf(fetcher.data);
  const received = new Date(item.createdAt).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <Card>
      <CardPanel className="flex flex-col gap-2 text-sm">
        <p className="flex items-center gap-2 font-medium text-base">
          <MailIcon className="size-4 text-muted-foreground" />
          {TOPIC_TITLES[item.topic]}
        </p>
        <p className="text-muted-foreground">
          Received {received}
          {item.accountId
            ? `, linked to account ${item.accountId} (now called "${item.accountName}")`
            : ", no linked account"}
        </p>
        <p className="wrap-break-word whitespace-pre-wrap">{item.message}</p>
        <p>
          Reply to{" "}
          <a
            href={`mailto:${mailbox(item.replyTo)}?subject=${encodeURIComponent("Your message to GeoBenching")}`}
            className="font-medium text-primary underline underline-offset-2 [overflow-wrap:anywhere]"
          >
            {item.replyTo}
          </a>
        </p>
      </CardPanel>
      <ActionMessage message={message} className="text-sm" />
      <CardFooter>
        <ConfirmDialog
          trigger={
            <Button variant="outline" disabled={fetcher.state !== "idle"}>
              <Trash2Icon />
              Delete message
            </Button>
          }
          title="Delete this message?"
          description="Delete it once you have replied or dealt with it. This cannot be undone."
          action="Delete message"
          onConfirm={() =>
            fetcher.submit(
              { intent: "deleteMessage", messageId: item.id },
              { method: "post" },
            )
          }
        />
      </CardFooter>
    </Card>
  );
}

export default function Admin({ loaderData }: Route.ComponentProps) {
  const {
    queue,
    heldPhotos,
    flagged,
    queuedVisitPhotos,
    messages,
    messageTotal,
    messagePage,
    messagePages,
  } = loaderData;
  const total =
    queue.length + heldPhotos.length + flagged.length + messageTotal;
  const [markedGone, setMarkedGone] = useState<string | null>(null);
  // A successful "Mark as gone" removes the card on revalidation. Using the same fetcher key here keeps that
  // fetcher, and its response, after the card unmounts. Only the action's confirmed goneBenchId shows the link:
  // a refused request (409), or the card leaving the queue for another reason, never does.
  const goneFetcher = useFetcher({
    key: missingFetcherKey(markedGone ?? "none"),
  });
  const confirmed = (goneFetcher.data as { goneBenchId?: string } | undefined)
    ?.goneBenchId;
  const goneId = markedGone && confirmed === markedGone ? markedGone : null;

  return (
    <div className="min-h-dvh">
      <AppHeader title="Review queue" />
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-5">
        <p className="text-muted-foreground text-sm">
          {total === 1 ? "1 item is" : `${total} items are`} waiting for a
          decision.
        </p>

        {goneId && (
          <Alert variant="success">
            <CircleCheckIcon />
            <AlertDescription>
              The bench is marked as gone.{" "}
              <Link to={`/?bench=${goneId}`} className="font-medium underline">
                Open bench
              </Link>
            </AlertDescription>
          </Alert>
        )}
        {total === 0 && (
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
          <QueueCard
            key={item.id}
            item={item}
            visitPhotos={queuedVisitPhotos.filter(
              (photo) => photo.benchId === item.id,
            )}
          />
        ))}
        {heldPhotos.map((item) => (
          <HeldVisitPhotoCard key={item.photoKey} item={item} />
        ))}
        {flagged.map((item) => (
          <MissingCard
            key={item.benchId}
            item={item}
            onMarkGone={setMarkedGone}
          />
        ))}
        {messagePages > 1 && (
          <p className="text-muted-foreground text-sm">
            Messages page {messagePage + 1} of {messagePages} ({messageTotal} in
            all), complaints and privacy requests first.
          </p>
        )}
        {messages.map((item) => (
          <MessageCard key={item.id} item={item} />
        ))}
        {messagePages > 1 && (
          <nav
            aria-label="Message pages"
            className="flex justify-between gap-2"
          >
            {messagePage > 0 ? (
              <Button
                variant="outline"
                render={<Link to={`?messages=${messagePage}`} />}
              >
                Previous messages
              </Button>
            ) : (
              <span />
            )}
            {messagePage + 1 < messagePages && (
              <Button
                variant="outline"
                render={<Link to={`?messages=${messagePage + 2}`} />}
              >
                Next messages
              </Button>
            )}
          </nav>
        )}
      </main>
    </div>
  );
}

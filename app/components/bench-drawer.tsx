import {
  CameraIcon,
  CheckIcon,
  CircleAlertIcon,
  EllipsisIcon,
  FlagIcon,
  MapPinOffIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useFetcher } from "react-router";
import type { BenchDetail, PublicVisit } from "~/.server/benches";
import type { BenchSummary } from "~/components/bench-map";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from "~/components/ui/drawer";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "~/components/ui/sheet";
import { Textarea } from "~/components/ui/textarea";
import { describeBench, formatMonth } from "~/lib/format";
import { PhotoError, prepareImages } from "~/lib/image";
import { useUser } from "~/lib/session";

type ReportState = "closed" | "open" | "sending" | "sent" | "failed";
type SaveResult = { ok: boolean; message: string };
type LoadResult = "loaded" | "not_found" | "failed";
type VisitResponse = {
  message?: string;
  photo?: { status: string; message: string } | null;
  detail?: BenchDetail | null;
};

const TRY_AGAIN = "Something went wrong. Please try again.";

/** The server's own words for a refused request (for example a suspended account), or the fallback. */
async function failureMessage(
  res: Response | null,
  fallback: string,
): Promise<string> {
  if (!res) return fallback;
  const body = (await res.json().catch(() => ({}))) as { message?: unknown };
  return typeof body.message === "string" && body.message
    ? body.message
    : fallback;
}

export function BenchDrawer({
  benchId,
  summary,
  onClose,
  onChanged,
}: {
  /** The bench to show, or null when the drawer is closed. */
  benchId: string | null;
  /** What the map knows about that bench, shown until its details load; null when opened from a link. */
  summary: BenchSummary | null;
  onClose: () => void;
  /** Fresh data for a bench after loading or changing it, or null when it is no longer available. */
  onChanged: (id: string, detail: BenchDetail | null) => void;
}) {
  const user = useUser();
  const isAdmin = user?.role === "admin";
  const [detail, setDetail] = useState<BenchDetail | null>(null);
  /** The details could not be loaded, as opposed to the bench being gone. */
  const [loadFailed, setLoadFailed] = useState(false);
  /** The visit photo shown large, or null for the bench's own photo. */
  const [shown, setShown] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Requests still running, by bench, so reopening a bench cannot send the same change twice. */
  const [pending, setPending] = useState<Record<string, number>>({});
  const [sheetOpen, setSheetOpen] = useState(false);
  const [report, setReport] = useState<ReportState>("closed");
  const [reason, setReason] = useState("");
  /**
   * Counts each time the drawer opens on a bench. A request remembers the opening it was made in, and its result
   * only reaches the drawer while that opening lasts, even if the same bench has since been closed and reopened.
   */
  const opening = useRef(0);
  /** The bench the current opening is on, or null while the drawer is closed. */
  const openBench = useRef<string | null>(null);
  /**
   * Numbers every request that can return a bench (detail loads and changes) in the order they start. A bench's
   * data is only taken from a request newer than the one last taken for that bench, so a slow response never
   * replaces what a later one showed.
   */
  const requests = useRef(0);
  /** By bench: the newest request whose data was taken. */
  const applied = useRef(new Map<string, number>());
  /** By bench: the newest request started. */
  const started = useRef(new Map<string, number>());
  /** By bench: the newest load started. */
  const newestLoad = useRef(new Map<string, number>());
  /** By bench: how many times data was taken, so a failed load can tell whether any arrived while it ran. */
  const takenCount = useRef(new Map<string, number>());
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const removal = useFetcher<{ ok?: boolean; message?: string }>();
  const removalFor = useRef<{ id: string; token: number } | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);

  // Starting on another bench (or closing) clears what the drawer showed, in the same render, so the previous
  // bench's notice or photo never shows for a frame.
  const [openedFor, setOpenedFor] = useState(benchId);
  if (openedFor !== benchId) {
    setOpenedFor(benchId);
    setDetail(null);
    setLoadFailed(false);
    setShown(null);
    setNotice(null);
    setSheetOpen(false);
    setReport("closed");
    setReason("");
  }

  const isCurrent = (token: number) => opening.current === token;

  /** Something in the drawer to keep keyboard focus on when the control that had it is disabled or removed. */
  const focusTarget = useCallback(
    () =>
      footerRef.current?.querySelector<HTMLElement>("button:not(:disabled)") ??
      popupRef.current,
    [],
  );
  /** Puts focus back in the drawer if it was lost, for example because the button that had it went away. */
  const settleFocus = useCallback(() => {
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) focusTarget()?.focus();
    });
  }, [focusTarget]);

  /** Numbers a request for a bench as it starts (see `requests`). */
  const startRequest = useCallback((id: string) => {
    requests.current += 1;
    started.current.set(id, requests.current);
    return requests.current;
  }, []);

  /**
   * Takes a bench's data from request number `seq`, unless data from a newer request has already been taken;
   * returns whether it was taken. The map hears about all data taken, so its marker stays right even if the user
   * has since opened another bench. The drawer shows it whenever that bench is open, including when a request from
   * an earlier opening finishes while the same bench is open again, so the reopened drawer does not keep offering
   * a change the server has already made. Only the data carries over: that request's notices stay with its opening.
   */
  const show = useCallback(
    (id: string, token: number, seq: number, next: BenchDetail | null) => {
      if (seq <= (applied.current.get(id) ?? 0)) return false;
      applied.current.set(id, seq);
      takenCount.current.set(id, (takenCount.current.get(id) ?? 0) + 1);
      if (openBench.current === id) {
        setDetail(next);
        setLoadFailed(false);
        if (opening.current !== token) settleFocus();
      }
      onChangedRef.current(id, next);
      return true;
    },
    [settleFocus],
  );

  /**
   * Fetches a bench's detail, trying once more if the request fails. Only a 404 means the bench is gone;
   * "failed" means the details could not be loaded and nothing is known about the bench.
   */
  const load = useCallback(
    async (
      id: string,
      token: number,
      signal?: AbortSignal,
    ): Promise<LoadResult> => {
      const seq = startRequest(id);
      newestLoad.current.set(id, seq);
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`/api/benches/${encodeURIComponent(id)}`, {
          signal,
        }).catch(() => null);
        if (signal?.aborted) return "failed";
        if (res?.status === 404) {
          show(id, token, seq, null);
          return "not_found";
        }
        const next = res?.ok
          ? ((await res.json().catch(() => null)) as BenchDetail | null)
          : null;
        if (next) {
          show(id, token, seq, next);
          return "loaded";
        }
      }
      return "failed";
    },
    [show, startRequest],
  );

  /**
   * Loads a bench, saying so in the drawer when its details cannot be loaded: only while that bench is open, only
   * for the newest load started for it, and only if no data for it was taken while this load ran.
   */
  const reload = useCallback(
    async (id: string, token: number, signal?: AbortSignal) => {
      if (openBench.current === id) setLoadFailed(false);
      const taken = takenCount.current.get(id) ?? 0;
      const result = load(id, token, signal);
      // load() numbers itself before its first await.
      const seq = newestLoad.current.get(id);
      if (
        (await result) === "failed" &&
        !signal?.aborted &&
        openBench.current === id &&
        newestLoad.current.get(id) === seq &&
        (takenCount.current.get(id) ?? 0) === taken
      )
        setLoadFailed(true);
    },
    [load],
  );

  // Each opening gets its token as soon as it is on screen, before any earlier request can finish into it.
  useLayoutEffect(() => {
    opening.current += 1;
    openBench.current = benchId;
  }, [benchId]);

  useEffect(() => {
    if (!benchId) return;
    const token = opening.current;
    const controller = new AbortController();
    reload(benchId, token, controller.signal);
    return () => controller.abort();
  }, [benchId, reload]);

  // After an admin removes a visit photo, reload the bench so the photo leaves the drawer.
  useEffect(() => {
    const request = removalFor.current;
    if (removal.state !== "idle" || !removal.data || !request) return;
    removalFor.current = null;
    if (removal.data.ok) {
      reload(request.id, request.token);
    } else if (opening.current === request.token) {
      setNotice(removal.data.message ?? "The photo could not be removed.");
    }
    if (opening.current === request.token) settleFocus();
  }, [removal.state, removal.data, reload, settleFocus]);

  /** Runs a change to a bench, marking that bench busy until it finishes, whichever opening it outlives. */
  async function track<T>(id: string, work: () => Promise<T>): Promise<T> {
    setPending((p) => ({ ...p, [id]: (p[id] ?? 0) + 1 }));
    try {
      return await work();
    } finally {
      setPending((p) => {
        const { [id]: count = 1, ...rest } = p;
        return count > 1 ? { ...rest, [id]: count - 1 } : rest;
      });
    }
  }

  /**
   * Takes the bench returned with a saved change (request number `seq`). The bench is fetched afresh instead when
   * the server could not read it back, when newer data has already been taken (so this response is older than what
   * is shown), or when a newer request for the bench has started meanwhile, since it may have read the bench before
   * this change.
   */
  async function changed(
    id: string,
    token: number,
    seq: number,
    next: BenchDetail | null | undefined,
  ) {
    const taken = next ? show(id, token, seq, next) : false;
    if (!taken || (started.current.get(id) ?? 0) > seq) await reload(id, token);
  }

  function saveVisit(id: string, photo: File | null): Promise<SaveResult> {
    const token = opening.current;
    return track(id, async () => {
      const form = new FormData();
      if (photo) {
        const { main, thumb } = await prepareImages(photo);
        form.set("main", main, "main.jpg");
        form.set("thumb", thumb, "thumb.jpg");
      }
      const seq = startRequest(id);
      const res = await fetch(`/api/benches/${id}/visit`, {
        method: "POST",
        body: form,
      }).catch(() => null);
      if (!res) return { ok: false, message: TRY_AGAIN };
      const body = (await res.json().catch(() => ({}))) as VisitResponse;
      if (res.status === 404) {
        // A 404 here can also mean the caller is no longer allowed to visit (for example suspended mid-request),
        // so ask for the bench itself: load() removes the marker and closes the drawer only on a confirmed 404.
        const confirmed = await load(id, token);
        return confirmed === "not_found"
          ? { ok: true, message: "" }
          : { ok: false, message: body.message ?? TRY_AGAIN };
      }
      if (res.status === 429) {
        return {
          ok: false,
          message:
            "You have reached the daily limit of 20 photos. Remove the photo to save your visit without one.",
        };
      }
      if (!res.ok) return { ok: false, message: body.message ?? TRY_AGAIN };
      // The visit is saved, whether or not the bench came back with it.
      await changed(id, token, seq, body.detail);
      const message = body.photo?.message ?? "Thanks for visiting.";
      if (isCurrent(token)) setNotice(message);
      return { ok: true, message };
    });
  }

  async function visitAgain(id: string) {
    const token = opening.current;
    const result = await saveVisit(id, null);
    if (!isCurrent(token)) return;
    setNotice(result.message || null);
    settleFocus();
  }

  // In these handlers the map is updated from a successful response even if the user has opened another bench
  // meanwhile (load() and changed() tell the map, or fetch the bench afresh when a response is older than what was
  // shown), and so is the drawer if the same bench is open again (see show()); only the drawer's notices are
  // limited to the opening that made the request.
  async function removeVisit(id: string) {
    const token = opening.current;
    const message = await track(id, async () => {
      const res = await fetch(`/api/benches/${id}/visit`, {
        method: "DELETE",
      }).catch(() => null);
      // reload() goes through load(), which tells the map, and shows "Try again" if the bench cannot be read.
      if (res?.ok) {
        await reload(id, token);
        return "Your visit has been removed.";
      }
      return failureMessage(
        res,
        "The visit could not be removed. Please try again.",
      );
    });
    if (!isCurrent(token)) return;
    setNotice(message);
    settleFocus();
  }

  async function flagMissing(id: string) {
    const token = opening.current;
    const message = await track(id, async () => {
      const seq = startRequest(id);
      const res = await fetch(`/api/benches/${id}/missing`, {
        method: "POST",
      }).catch(() => null);
      if (res?.ok) {
        const body = (await res.json().catch(() => ({}))) as VisitResponse;
        await changed(id, token, seq, body.detail);
        return null;
      }
      const failure = await failureMessage(
        res,
        "The bench could not be flagged. Please try again.",
      );
      // As for visits: only a confirmed 404 from the bench itself removes the marker.
      if (res?.status === 404 && (await load(id, token)) === "not_found")
        return null;
      return failure;
    });
    if (!isCurrent(token)) return;
    if (message) setNotice(message);
    settleFocus();
  }

  async function sendReport(id: string) {
    if (!reason.trim()) return;
    const token = opening.current;
    setReport("sending");
    const res = await fetch(`/api/benches/${id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    }).catch(() => null);
    if (!isCurrent(token)) return;
    setReport(res?.ok ? "sent" : "failed");
  }

  function removePhoto(id: string, photoKey: string) {
    removalFor.current = { id, token: opening.current };
    removal.submit(
      { intent: "removeVisitPhoto", photoKey },
      { method: "post", action: "/admin" },
    );
  }

  // Only the details of the bench now open are shown: after switching benches, the previous bench's details are
  // never drawn under the new bench's title.
  const current = detail && detail.id === benchId ? detail : null;
  const bench = current ?? (summary?.id === benchId ? summary : null);
  const busy = benchId !== null && (pending[benchId] ?? 0) > 0;
  const visitPhotos = (current?.visits ?? []).filter(
    (visit): visit is PublicVisit & { photoKey: string } =>
      visit.photoKey !== null,
  );
  // A photo that has left the bench (its visit or the photo removed) is no longer shown large.
  const large =
    shown && visitPhotos.some((visit) => visit.photoKey === shown)
      ? shown
      : null;
  const mine = current?.myVisit ?? null;
  // Every visit returned, with or without a photo. Visits have no id, so a key is built from what is shown.
  const seen = new Map<string, number>();
  const visits = (current?.visits ?? []).map((visit) => {
    const base = `${visit.displayName}|${visit.month}|${visit.photoKey ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}|${n}`, visit };
  });

  return (
    <Drawer open={benchId !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerPopup ref={popupRef} showBar className="mx-auto max-w-lg">
        {benchId && (
          <>
            {/* One scrolling body: separate DrawerPanels each claim full height and split the drawer between them. */}
            <DrawerPanel className="flex flex-col gap-2 pt-7! pb-4!">
              <div className="relative">
                {bench ? (
                  <img
                    src={`/photos/${large ?? bench.photoKey}/main`}
                    alt={
                      large
                        ? "The bench, taken by a visitor"
                        : (bench.note ?? "A bench")
                    }
                    className="aspect-4/3 w-full rounded-xl bg-muted object-contain"
                  />
                ) : (
                  <div className="aspect-4/3 w-full rounded-xl bg-muted" />
                )}
                {isAdmin && large && (
                  <ConfirmDialog
                    trigger={
                      <Button
                        size="sm"
                        variant="destructive-outline"
                        className="absolute end-3 bottom-3 shadow-md"
                        disabled={removal.state !== "idle"}
                      >
                        <Trash2Icon />
                        Remove photo
                      </Button>
                    }
                    title="Remove this photo?"
                    description="The visit stays, but this photo is deleted. This cannot be undone."
                    action="Remove photo"
                    onConfirm={() => removePhoto(benchId, large)}
                  />
                )}
              </div>
              {bench && visitPhotos.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  <Thumb
                    photoKey={bench.photoKey}
                    label="The bench photo"
                    selected={large === null}
                    onClick={() => setShown(null)}
                  />
                  {visitPhotos.map((visit) => (
                    <Thumb
                      key={visit.photoKey}
                      photoKey={visit.photoKey}
                      label={`Photo by ${visit.displayName}, ${formatMonth(visit.month)}`}
                      selected={large === visit.photoKey}
                      onClick={() => setShown(visit.photoKey)}
                    />
                  ))}
                </div>
              )}
              <DrawerHeader className="relative mt-2 p-0! pe-12!">
                <DrawerTitle>
                  {bench ? (bench.note ?? "A bench") : "Bench"}
                </DrawerTitle>
                <DrawerDescription>
                  {bench ? describeBench(bench) : loadFailed ? "" : "Loading…"}
                </DrawerDescription>
                <DrawerClose
                  aria-label="Close"
                  className="absolute end-0 -top-2"
                  render={<Button size="icon" variant="ghost" />}
                >
                  <XIcon />
                </DrawerClose>
              </DrawerHeader>
              {current?.missing && (
                <div>
                  <Alert variant="warning">
                    <TriangleAlertIcon />
                    <AlertDescription>
                      Reported missing by {current.missingCount} people
                    </AlertDescription>
                  </Alert>
                </div>
              )}
              {/* Live regions stay mounted while the drawer is open; only their text changes. */}
              <div
                className={
                  loadFailed
                    ? "flex items-center justify-between gap-2"
                    : "sr-only"
                }
              >
                <p className="text-muted-foreground text-sm" role="status">
                  {loadFailed ? "The bench's details could not be loaded." : ""}
                </p>
                {loadFailed && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => reload(benchId, opening.current)}
                  >
                    Try again
                  </Button>
                )}
              </div>
              {visits.length > 0 && (
                <div>
                  <ul className="flex flex-col gap-2" aria-label="Visits">
                    {visits.map(({ key, visit }) => (
                      <li key={key} className="flex items-center gap-2 text-sm">
                        {visit.photoKey ? (
                          <img
                            src={`/photos/${visit.photoKey}/thumb`}
                            alt=""
                            className="size-8 shrink-0 rounded-md bg-muted object-cover"
                          />
                        ) : (
                          <span className="size-8 shrink-0" />
                        )}
                        <span className="min-w-0 truncate">
                          {visit.displayName}, {formatMonth(visit.month)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className={notice ? undefined : "sr-only"}>
                <p className="text-muted-foreground text-sm" role="status">
                  {notice ?? ""}
                </p>
              </div>
            </DrawerPanel>
            {user && current?.status === "published" && (
              <DrawerFooter>
                <div ref={footerRef} className="flex w-full flex-col gap-3">
                  {mine ? (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-sm">
                          <CheckIcon className="size-4 text-success" />
                          Visited, {formatMonth(mine.month)}
                        </p>
                        {mine.photoStatus === "pending" && (
                          <p className="text-muted-foreground text-sm">
                            {mine.moderationReason ??
                              "Your photo is waiting for review."}
                          </p>
                        )}
                        {mine.photoStatus === "rejected" && (
                          <p className="text-destructive-foreground text-sm">
                            Your photo was not accepted.
                            {mine.moderationReason
                              ? ` ${mine.moderationReason}`
                              : ""}
                          </p>
                        )}
                      </div>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              aria-label="Visit options"
                              size="icon"
                              variant="ghost"
                              disabled={busy}
                            />
                          }
                        >
                          <EllipsisIcon />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          <MenuItem onClick={() => visitAgain(current.id)}>
                            Visited again
                          </MenuItem>
                          <MenuItem onClick={() => setSheetOpen(true)}>
                            Update photo
                          </MenuItem>
                          <MenuItem
                            variant="destructive"
                            onClick={() => removeVisit(current.id)}
                          >
                            Remove visit
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    </div>
                  ) : (
                    <Button
                      size="lg"
                      disabled={busy}
                      onClick={() => setSheetOpen(true)}
                    >
                      <CheckIcon />
                      I've been here
                    </Button>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {current.iFlaggedMissing ? (
                      <p className="text-muted-foreground text-sm">
                        Thanks, flagged as missing
                      </p>
                    ) : (
                      <ConfirmDialog
                        tone="default"
                        trigger={
                          <Button variant="ghost" size="sm" disabled={busy}>
                            <MapPinOffIcon />
                            Bench missing?
                          </Button>
                        }
                        title="Is this bench missing?"
                        description="If you were here and the bench has gone, let us know. When two people say so, the bench is shown as possibly missing."
                        action="Flag as missing"
                        onConfirm={() => flagMissing(current.id)}
                      />
                    )}
                    {report === "closed" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setReport("open")}
                      >
                        <FlagIcon />
                        Report this bench
                      </Button>
                    )}
                  </div>
                  {report === "sent" && (
                    <p className="text-muted-foreground text-sm">
                      Reported, thank you.
                    </p>
                  )}
                  {(report === "open" ||
                    report === "sending" ||
                    report === "failed") && (
                    <div className="flex w-full flex-col gap-2">
                      <Textarea
                        value={reason}
                        maxLength={280}
                        rows={2}
                        disabled={report === "sending"}
                        placeholder="What is wrong with this bench or its photos?"
                        onChange={(event) => setReason(event.target.value)}
                      />
                      {report === "failed" && (
                        <p className="text-destructive-foreground text-sm">
                          The report could not be sent. Please try again.
                        </p>
                      )}
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={report === "sending"}
                          onClick={() => setReport("closed")}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          disabled={!reason.trim() || report === "sending"}
                          onClick={() => sendReport(current.id)}
                        >
                          Send report
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </DrawerFooter>
            )}
          </>
        )}
      </DrawerPopup>
      <VisitSheet
        open={sheetOpen && benchId !== null}
        title={mine ? "Update your photo" : "Record your visit"}
        onOpenChange={setSheetOpen}
        // The button that opened the sheet may be gone once the visit is saved, so focus goes back to the drawer.
        finalFocus={() => focusTarget()}
        onSave={(photo) =>
          benchId
            ? saveVisit(benchId, photo)
            : Promise.resolve({ ok: true, message: "" })
        }
      />
    </Drawer>
  );
}

function Thumb({
  photoKey,
  label,
  selected,
  onClick,
}: {
  photoKey: string;
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected}
      className={`size-16 shrink-0 overflow-hidden rounded-lg border-2 ${selected ? "border-primary" : "border-transparent"}`}
    >
      <img
        src={`/photos/${photoKey}/thumb`}
        alt=""
        className="size-full object-cover"
      />
    </button>
  );
}

/** "I've been here": an optional photo, then Save visit. Resizing happens in the browser, as on /add. */
function VisitSheet({
  open,
  title,
  onOpenChange,
  finalFocus,
  onSave,
}: {
  open: boolean;
  title: string;
  onOpenChange: (open: boolean) => void;
  /** Where keyboard focus goes when the sheet closes. */
  finalFocus: () => HTMLElement | null;
  onSave: (photo: File | null) => Promise<SaveResult>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => void (preview && URL.revokeObjectURL(preview)),
    [preview],
  );
  useEffect(() => {
    if (open) return;
    setFile(null);
    setPreview(null);
    setError(null);
  }, [open]);

  function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
    setError(null);
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await onSave(file);
      if (result.ok) onOpenChange(false);
      else setError(result.message);
    } catch (caught) {
      setError(caught instanceof PhotoError ? caught.message : TRY_AGAIN);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetPopup side="bottom" finalFocus={finalFocus}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            Add a photo if you like. It is checked before anyone else sees it.
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="flex flex-col gap-3">
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={pick}
          />
          {preview && (
            <img
              src={preview}
              alt="The bench as you saw it"
              className="aspect-4/3 w-full rounded-xl bg-muted object-contain"
            />
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              <CameraIcon />
              {file ? "Choose another photo" : "Add a photo"}
            </Button>
            {file && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setFile(null);
                  setPreview(null);
                }}
              >
                Remove photo
              </Button>
            )}
          </div>
          {error && (
            <Alert variant="error">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </SheetPanel>
        <SheetFooter>
          <Button
            className="w-full"
            loading={busy}
            disabled={busy}
            onClick={save}
          >
            {busy && file ? "Checking your photo…" : "Save visit"}
          </Button>
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

import {
  CameraIcon,
  CheckIcon,
  CircleAlertIcon,
  EllipsisIcon,
  FlagIcon,
  MapPinOffIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { BenchDetail, PublicVisit } from "~/.server/benches";
import type { BenchSummary } from "~/components/bench-map";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Drawer,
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

export function BenchDrawer({
  bench,
  onClose,
  onChanged,
}: {
  /** The bench chosen on the map, or null when the drawer is closed. */
  bench: BenchSummary | null;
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
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [report, setReport] = useState<ReportState>("closed");
  const [reason, setReason] = useState("");
  const openId = useRef<string | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const removal = useFetcher<{ ok?: boolean; message?: string }>();
  const removalFor = useRef<string | null>(null);
  const benchId = bench?.id ?? null;

  /**
   * Takes fresh data for a bench. The map always hears about it, so its marker stays right even if the user has
   * since opened another bench; the drawer only shows it while that bench is still open.
   */
  const show = useCallback((id: string, next: BenchDetail | null) => {
    if (openId.current === id) setDetail(next);
    onChangedRef.current(id, next);
  }, []);

  /**
   * Fetches a bench's detail, trying once more if the request fails. Only a 404 means the bench is gone;
   * "failed" means the details could not be loaded and nothing is known about the bench.
   */
  const load = useCallback(
    async (id: string, signal?: AbortSignal): Promise<LoadResult> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`/api/benches/${id}`, { signal }).catch(
          () => null,
        );
        if (signal?.aborted) return "failed";
        if (res?.status === 404) {
          show(id, null);
          return "not_found";
        }
        const next = res?.ok
          ? ((await res.json().catch(() => null)) as BenchDetail | null)
          : null;
        if (next) {
          show(id, next);
          return "loaded";
        }
      }
      return "failed";
    },
    [show],
  );

  /** Loads the open bench, saying so in the drawer when its details cannot be loaded. */
  const reload = useCallback(
    async (id: string, signal?: AbortSignal) => {
      if (openId.current === id) setLoadFailed(false);
      const result = await load(id, signal);
      if (openId.current === id && !signal?.aborted)
        setLoadFailed(result === "failed");
    },
    [load],
  );

  useEffect(() => {
    openId.current = benchId;
    setDetail(null);
    setLoadFailed(false);
    setShown(null);
    setNotice(null);
    setBusy(false);
    setSheetOpen(false);
    setReport("closed");
    setReason("");
    if (!benchId) return;
    const controller = new AbortController();
    reload(benchId, controller.signal);
    return () => controller.abort();
  }, [benchId, reload]);

  // After an admin removes a visit photo, reload the bench so the photo leaves the drawer.
  useEffect(() => {
    const id = removalFor.current;
    if (removal.state !== "idle" || !removal.data || !id) return;
    removalFor.current = null;
    if (removal.data.ok) {
      if (openId.current === id) setShown(null);
      reload(id);
    } else if (openId.current === id) {
      setNotice(removal.data.message ?? "The photo could not be removed.");
    }
  }, [removal.state, removal.data, reload]);

  /** Takes the bench returned with a saved change, or fetches it when the server could not read it back. */
  async function changed(id: string, next: BenchDetail | null | undefined) {
    if (next) show(id, next);
    else await reload(id);
  }

  async function saveVisit(
    id: string,
    photo: File | null,
  ): Promise<SaveResult> {
    const form = new FormData();
    if (photo) {
      const { main, thumb } = await prepareImages(photo);
      form.set("main", main, "main.jpg");
      form.set("thumb", thumb, "thumb.jpg");
    }
    const res = await fetch(`/api/benches/${id}/visit`, {
      method: "POST",
      body: form,
    }).catch(() => null);
    if (!res) return { ok: false, message: TRY_AGAIN };
    const body = (await res.json().catch(() => ({}))) as VisitResponse;
    if (res.status === 404) {
      // A 404 here can also mean the caller is no longer allowed to visit (for example suspended mid-request),
      // so ask for the bench itself: load() removes the marker and closes the drawer only on a confirmed 404.
      const confirmed = await load(id);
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
    await changed(id, body.detail);
    const message = body.photo?.message ?? "Thanks for visiting.";
    if (openId.current === id) setNotice(message);
    return { ok: true, message };
  }

  async function visitAgain(id: string) {
    setBusy(true);
    const result = await saveVisit(id, null);
    if (openId.current !== id) return;
    setBusy(false);
    setNotice(result.message || null);
  }

  // In both handlers the map is updated from a successful response even if the user has opened another bench
  // meanwhile (load() and changed() always tell the map); only the drawer's own busy state and notices are
  // limited to the bench still open.
  async function removeVisit(id: string) {
    setBusy(true);
    const res = await fetch(`/api/benches/${id}/visit`, {
      method: "DELETE",
    }).catch(() => null);
    // reload() goes through load(), which always tells the map, and shows "Try again" if the bench cannot be read.
    if (res?.ok) await reload(id);
    if (openId.current !== id) return;
    setBusy(false);
    setNotice(
      res?.ok
        ? "Your visit has been removed."
        : "The visit could not be removed. Please try again.",
    );
  }

  async function flagMissing(id: string) {
    setBusy(true);
    const res = await fetch(`/api/benches/${id}/missing`, {
      method: "POST",
    }).catch(() => null);
    if (res?.ok) {
      const body = (await res.json().catch(() => ({}))) as VisitResponse;
      await changed(id, body.detail);
    } else if (res?.status === 404) {
      // As for visits: only a confirmed 404 from the bench itself removes the marker.
      await load(id);
    }
    if (openId.current !== id) return;
    setBusy(false);
    if (!res?.ok)
      setNotice("The bench could not be flagged. Please try again.");
  }

  async function sendReport(id: string) {
    if (!reason.trim()) return;
    setReport("sending");
    const res = await fetch(`/api/benches/${id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    }).catch(() => null);
    if (openId.current !== id) return;
    setReport(res?.ok ? "sent" : "failed");
  }

  function removePhoto(id: string, photoKey: string) {
    removalFor.current = id;
    removal.submit(
      { intent: "removeVisitPhoto", photoKey },
      { method: "post", action: "/admin" },
    );
  }

  const summary = detail ?? bench;
  const visitPhotos = (detail?.visits ?? []).filter(
    (visit): visit is PublicVisit & { photoKey: string } =>
      visit.photoKey !== null,
  );
  const mine = detail?.myVisit ?? null;
  // Every visit returned, with or without a photo. Visits have no id, so a key is built from what is shown.
  const seen = new Map<string, number>();
  const visits = (detail?.visits ?? []).map((visit) => {
    const base = `${visit.displayName}|${visit.month}|${visit.photoKey ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}|${n}`, visit };
  });

  return (
    <Drawer open={bench !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerPopup showBar className="mx-auto max-w-lg">
        {bench && summary && (
          <>
            <DrawerPanel className="flex flex-col gap-2 pt-7! pb-0!">
              <div className="relative">
                <img
                  src={`/photos/${shown ?? bench.photoKey}/main`}
                  alt={
                    shown
                      ? "The bench, taken by a visitor"
                      : (bench.note ?? "A bench")
                  }
                  className="aspect-4/3 w-full rounded-xl bg-muted object-cover"
                />
                {isAdmin && shown && (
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
                    onConfirm={() => removePhoto(bench.id, shown)}
                  />
                )}
              </div>
              {visitPhotos.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  <Thumb
                    photoKey={bench.photoKey}
                    label="The bench photo"
                    selected={shown === null}
                    onClick={() => setShown(null)}
                  />
                  {visitPhotos.map((visit) => (
                    <Thumb
                      key={visit.photoKey}
                      photoKey={visit.photoKey}
                      label={`Photo by ${visit.displayName}, ${formatMonth(visit.month)}`}
                      selected={shown === visit.photoKey}
                      onClick={() => setShown(visit.photoKey)}
                    />
                  ))}
                </div>
              )}
            </DrawerPanel>
            <DrawerHeader>
              <DrawerTitle>{bench.note ?? "A bench"}</DrawerTitle>
              <DrawerDescription>{describeBench(summary)}</DrawerDescription>
            </DrawerHeader>
            {detail?.missing && (
              <DrawerPanel className="py-0!">
                <Alert variant="warning">
                  <TriangleAlertIcon />
                  <AlertDescription>
                    Reported missing by {detail.missingCount} people
                  </AlertDescription>
                </Alert>
              </DrawerPanel>
            )}
            {loadFailed && (
              <DrawerPanel className="flex items-center justify-between gap-2 py-0!">
                <p className="text-muted-foreground text-sm" role="status">
                  The bench's details could not be loaded.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => reload(bench.id)}
                >
                  Try again
                </Button>
              </DrawerPanel>
            )}
            {visits.length > 0 && (
              <DrawerPanel className="py-0!">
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
              </DrawerPanel>
            )}
            {user && detail?.status === "published" && (
              <DrawerFooter>
                <div className="flex w-full flex-col gap-3">
                  {notice && (
                    <p className="text-muted-foreground text-sm" role="status">
                      {notice}
                    </p>
                  )}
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
                          <MenuItem onClick={() => visitAgain(detail.id)}>
                            Visited again
                          </MenuItem>
                          <MenuItem onClick={() => setSheetOpen(true)}>
                            Update photo
                          </MenuItem>
                          <MenuItem
                            variant="destructive"
                            onClick={() => removeVisit(detail.id)}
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
                    {detail.iFlaggedMissing ? (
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
                        onConfirm={() => flagMissing(detail.id)}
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
                          onClick={() => sendReport(detail.id)}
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
        open={sheetOpen && bench !== null}
        title={mine ? "Update your photo" : "Record your visit"}
        onOpenChange={setSheetOpen}
        onSave={(photo) =>
          bench
            ? saveVisit(bench.id, photo)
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
  onSave,
}: {
  open: boolean;
  title: string;
  onOpenChange: (open: boolean) => void;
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
      <SheetPopup side="bottom">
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
              className="aspect-4/3 w-full rounded-xl object-cover"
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

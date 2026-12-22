import {
  CameraIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  ClockIcon,
  HourglassIcon,
  InfoIcon,
  MapPinIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { requireSignedIn } from "~/.server/guard";
import { AppHeader } from "~/components/app-header";
import { PinPicker } from "~/components/pin-picker";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Textarea } from "~/components/ui/textarea";
import { PhotoError, prepareImages, readGps } from "~/lib/image";
import type { Route } from "./+types/add";

export function meta() {
  return [{ title: "Add a bench · GeoBenching" }];
}

export function loader({ context }: Route.LoaderArgs) {
  requireSignedIn(context);
  return null;
}

type OutcomeKind = "published" | "pending" | "rejected" | "limit";
type Position = { lat: number; lng: number };

const OUTCOMES: Record<
  OutcomeKind,
  { icon: React.ReactNode; title: string; description: string; tone: string }
> = {
  published: {
    icon: <CircleCheckIcon />,
    title: "Your bench is on the map",
    description: "Thanks for adding it. Anyone can see it now.",
    tone: "bg-success/10 text-success-foreground",
  },
  pending: {
    icon: <ClockIcon />,
    title: "Waiting for review",
    description: "A moderator will take a look before it appears on the map.",
    tone: "bg-warning/10 text-warning-foreground",
  },
  rejected: {
    icon: <CircleXIcon />,
    title: "Photo not accepted",
    description: "The photo has been removed.",
    tone: "bg-destructive/10 text-destructive-foreground",
  },
  limit: {
    icon: <HourglassIcon />,
    title: "Daily limit reached",
    description:
      "You can add 20 photos a day, counting bench photos and visit photos.",
    tone: "bg-muted text-muted-foreground",
  },
};

const NOTE_LIMIT = 280;
const LOCATION_SOURCE = {
  photo: "From your photo",
  device: "From your device",
} as const;

function devicePosition(): Promise<Position | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  });
}

export default function Add() {
  const fileInput = useRef<HTMLInputElement>(null);
  const pickCount = useRef(0);
  const placedByHand = useRef(false);
  const submitting = useRef(false);

  const [file, setFile] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [pin, setPin] = useState<Position | null>(null);
  const [source, setSource] = useState<
    keyof typeof LOCATION_SOURCE | "manual" | null
  >(null);
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    kind: OutcomeKind;
    detail: string | null;
    at?: Position;
  } | null>(null);

  useEffect(
    () => () => void (photoUrl && URL.revokeObjectURL(photoUrl)),
    [photoUrl],
  );

  async function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    const thisPick = ++pickCount.current;
    placedByHand.current = false;
    setFile(picked);
    setPhotoUrl(URL.createObjectURL(picked));
    setPin(null);
    setSource(null);
    setError(null);
    setLocating(true);
    const fromPhoto = await readGps(picked);
    if (pickCount.current !== thisPick) return;
    const found =
      fromPhoto ?? (placedByHand.current ? null : await devicePosition());
    if (pickCount.current !== thisPick) return;
    setLocating(false);
    if (found && !placedByHand.current) {
      setPin(found);
      setSource(fromPhoto ? "photo" : "device");
    }
  }

  async function submit() {
    if (!file || !pin || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const { main, thumb } = await prepareImages(file);
      const form = new FormData();
      form.set("main", main, "main.jpg");
      form.set("thumb", thumb, "thumb.jpg");
      form.set("lat", String(pin.lat));
      form.set("lng", String(pin.lng));
      form.set("note", note);
      const res = await fetch("/api/benches", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        status?: "published" | "pending" | "rejected";
        resetAt?: number;
      };
      if (res.ok && body.status) {
        setOutcome({
          kind: body.status,
          detail: body.status === "published" ? null : (body.message ?? null),
          at: pin,
        });
      } else if (res.status === 429) {
        const when = body.resetAt
          ? new Date(body.resetAt).toLocaleString("en-GB", {
              weekday: "long",
              hour: "2-digit",
              minute: "2-digit",
            })
          : null;
        setOutcome({
          kind: "limit",
          detail: when
            ? `You can add 20 photos a day, counting bench photos and visit photos. You can upload again after ${when}.`
            : null,
        });
      } else {
        setError(body.message ?? "Something went wrong. Please try again.");
      }
    } catch (caught) {
      setError(
        caught instanceof PhotoError
          ? caught.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (outcome) {
    const result = OUTCOMES[outcome.kind];
    // Published and pending benches open the map on their own location.
    const mapLink =
      outcome.at && (outcome.kind === "published" || outcome.kind === "pending")
        ? `/?at=${outcome.at.lat.toFixed(5)},${outcome.at.lng.toFixed(5)}`
        : "/";
    return (
      <div className="min-h-dvh">
        <AppHeader title="Add a bench" />
        <main className="mx-auto flex max-w-2xl flex-col px-4 py-16">
          <Empty>
            <EmptyHeader>
              <EmptyMedia
                className={`size-14 rounded-full [&_svg]:size-7 ${result.tone}`}
              >
                {result.icon}
              </EmptyMedia>
              <EmptyTitle>{result.title}</EmptyTitle>
              <EmptyDescription>
                {outcome.detail ?? result.description}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex gap-2">
                <Button render={<Link to={mapLink} />}>Back to the map</Button>
                {outcome.kind !== "limit" && (
                  <Button
                    variant="outline"
                    render={<Link to="/add" reloadDocument />}
                  >
                    Add another
                  </Button>
                )}
              </div>
            </EmptyContent>
          </Empty>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh pb-28">
      <AppHeader title="Add a bench" />
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onPick}
      />

      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        <section className="flex flex-col gap-2">
          <h2 className="font-medium text-sm">1. Photo</h2>
          {photoUrl ? (
            <div className="relative">
              <img
                src={photoUrl}
                alt="Your bench"
                className="aspect-4/3 w-full rounded-xl bg-muted object-contain"
              />
              <Button
                size="sm"
                variant="outline"
                className="absolute end-3 bottom-3 shadow-md"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <RefreshCwIcon />
                Retake
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex aspect-4/3 w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-muted/40 text-muted-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <CameraIcon className="size-7" />
              </span>
              <span className="font-medium text-foreground">
                Take a photo of the bench
              </span>
              <span className="text-sm">or choose one from your library</span>
            </button>
          )}
          <Alert variant="info">
            <InfoIcon />
            <AlertDescription>
              Please avoid photographing people, and think twice before pinning
              a bench at your own home.
            </AlertDescription>
          </Alert>
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium text-sm">2. Location</h2>
            {source && source !== "manual" && (
              <Badge variant="success">
                <MapPinIcon />
                {LOCATION_SOURCE[source]}
              </Badge>
            )}
          </div>
          <div className="h-56 overflow-hidden rounded-xl border">
            <PinPicker
              pin={pin}
              disabled={busy}
              onPinChange={(next) => {
                placedByHand.current = true;
                setPin(next);
                setSource("manual");
              }}
            />
          </div>
          <p className="text-muted-foreground text-sm">
            {locating
              ? "Finding the location…"
              : file && !pin
                ? "We could not find the location. Tap the map to place the pin."
                : "Tap the map or drag the pin to adjust."}
          </p>
        </section>

        <section>
          <Field>
            <FieldLabel>3. Note (optional)</FieldLabel>
            <Textarea
              value={note}
              maxLength={NOTE_LIMIT}
              rows={3}
              disabled={busy}
              placeholder="What makes this bench worth a sit?"
              onChange={(event) => setNote(event.target.value)}
            />
            <FieldDescription className="self-end tabular-nums">
              {note.length}/{NOTE_LIMIT}
            </FieldDescription>
          </Field>
        </section>

        {error && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </main>

      <div className="fixed inset-x-0 bottom-0 border-t bg-background/90 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-2xl">
          <Button
            size="xl"
            className="w-full"
            disabled={!file || !pin || busy}
            loading={busy}
            onClick={submit}
          >
            {busy ? "Checking your photo…" : "Add bench"}
          </Button>
        </div>
      </div>
    </div>
  );
}

import { CameraIcon, CircleCheckIcon, CircleXIcon, ClockIcon, HourglassIcon, InfoIcon, MapPinIcon, RefreshCwIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AppHeader } from "~/components/app-header";
import { BenchPhoto } from "~/components/bench-photo";
import { MapView } from "~/components/map-view";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Textarea } from "~/components/ui/textarea";

export function meta() {
  return [{ title: "Add a bench · GeoBenching" }];
}

type Outcome = "published" | "pending" | "rejected" | "limit";

const OUTCOMES: Record<Outcome, { icon: React.ReactNode; title: string; description: string; tone: string }> = {
  published: {
    icon: <CircleCheckIcon />,
    title: "Your bench is on the map",
    description: "Thanks for adding it. Anyone can see it now.",
    tone: "bg-success/10 text-success-foreground",
  },
  pending: {
    icon: <ClockIcon />,
    title: "Waiting for review",
    description: "The photo may show people or number plates, so a moderator will take a look before it appears on the map.",
    tone: "bg-warning/10 text-warning-foreground",
  },
  rejected: {
    icon: <CircleXIcon />,
    title: "Photo not accepted",
    description: "The photo appears to contain inappropriate content, so it has been removed.",
    tone: "bg-destructive/10 text-destructive-foreground",
  },
  limit: {
    icon: <HourglassIcon />,
    title: "Daily limit reached",
    description: "You can add 20 benches a day. You can upload again after 09:14 tomorrow.",
    tone: "bg-muted text-muted-foreground",
  },
};

const NOTE_LIMIT = 280;

export default function Add() {
  // Mockup only: ?state=ready|published|pending|rejected|limit jumps straight to a state.
  const [params] = useSearchParams();
  const initial = params.get("state");
  const fileInput = useRef<HTMLInputElement>(null);

  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [hasPhoto, setHasPhoto] = useState(initial === "ready");
  const [pin, setPin] = useState({ lat: 51.5079, lng: -0.1657 });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(initial && initial in OUTCOMES ? (initial as Outcome) : null);

  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setPhotoUrl(URL.createObjectURL(file));
    setHasPhoto(true);
  }

  function submit() {
    setBusy(true);
    setTimeout(() => {
      setBusy(false);
      setOutcome("published");
    }, 1400);
  }

  if (outcome) {
    const result = OUTCOMES[outcome];
    return (
      <div className="min-h-dvh">
        <AppHeader title="Add a bench" />
        <main className="mx-auto flex max-w-2xl flex-col px-4 py-16">
          <Empty>
            <EmptyHeader>
              <EmptyMedia className={`size-14 rounded-full [&_svg]:size-7 ${result.tone}`}>{result.icon}</EmptyMedia>
              <EmptyTitle>{result.title}</EmptyTitle>
              <EmptyDescription>{result.description}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex gap-2">
                <Button render={<Link to="/" />}>Back to the map</Button>
                {outcome !== "limit" && (
                  <Button variant="outline" render={<Link to="/add" reloadDocument />}>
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
      <input ref={fileInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPick} />

      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        <section className="flex flex-col gap-2">
          <h2 className="font-medium text-sm">1. Photo</h2>
          {hasPhoto ? (
            <div className="relative">
              {photoUrl ? (
                <img src={photoUrl} alt="Your bench" className="aspect-4/3 w-full rounded-xl object-cover" />
              ) : (
                <BenchPhoto hue={150} className="aspect-4/3 w-full" />
              )}
              <Button size="sm" variant="outline" className="absolute end-3 bottom-3 shadow-md" onClick={() => fileInput.current?.click()}>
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
              <span className="font-medium text-foreground">Take a photo of the bench</span>
              <span className="text-sm">or choose one from your library</span>
            </button>
          )}
          <Alert variant="info">
            <InfoIcon />
            <AlertDescription>Please avoid photographing people, and think twice before pinning a bench at your own home.</AlertDescription>
          </Alert>
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium text-sm">2. Location</h2>
            {hasPhoto && (
              <Badge variant="success">
                <MapPinIcon />
                From your photo
              </Badge>
            )}
          </div>
          <div className="h-56 overflow-hidden rounded-xl border">
            <MapView center={pin} zoom={15.5} pin={pin} onPinChange={setPin} showControls={false} />
          </div>
          <p className="text-muted-foreground text-sm">Tap the map or drag the pin to adjust.</p>
        </section>

        <section>
          <Field>
            <FieldLabel>3. Note (optional)</FieldLabel>
            <Textarea
              value={note}
              maxLength={NOTE_LIMIT}
              rows={3}
              placeholder="What makes this bench worth a sit?"
              onChange={(event) => setNote(event.target.value)}
            />
            <FieldDescription className="self-end tabular-nums">
              {note.length}/{NOTE_LIMIT}
            </FieldDescription>
          </Field>
        </section>
      </main>

      <div className="fixed inset-x-0 bottom-0 border-t bg-background/90 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-2xl">
          <Button size="xl" className="w-full" disabled={!hasPhoto || busy} loading={busy} onClick={submit}>
            {busy ? "Checking your photo…" : "Add bench"}
          </Button>
        </div>
      </div>
    </div>
  );
}

import { CameraIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { BenchDetail } from "~/.server/benches";
import { AppHeader } from "~/components/app-header";
import { BenchDrawer } from "~/components/bench-drawer";
import {
  BenchMap,
  type BenchMapHandle,
  type BenchSummary,
} from "~/components/bench-map";
import { Button } from "~/components/ui/button";
import { parseCentre } from "~/lib/bbox";
import { useUser } from "~/lib/session";

export function meta() {
  return [
    { title: "GeoBenching" },
    { name: "description", content: "A map of benches, one photo at a time." },
  ];
}

/** What the map would know about a bench, from its detail. */
function summaryOf(detail: BenchDetail): BenchSummary {
  return {
    id: detail.id,
    note: detail.note,
    displayName: detail.displayName,
    added: detail.added,
    photoKey: detail.photoKey,
    visitCount: detail.visitCount,
    lastVisited: detail.lastVisited,
    missing: detail.missing,
  };
}

export default function Home() {
  const signedIn = useUser() !== null;
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCentre = parseCentre(searchParams.get("at"));
  const linkedBench = searchParams.get("bench");
  const [selected, setSelected] = useState<BenchSummary | null>(null);
  const map = useRef<BenchMapHandle>(null);

  // `/?bench=<id>` opens that bench's drawer, for example from the review queue after "Mark as gone". The detail
  // API answers 404 for a bench the viewer may not see, and then nothing opens.
  useEffect(() => {
    if (!linkedBench) return;
    const controller = new AbortController();
    fetch(`/api/benches/${encodeURIComponent(linkedBench)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<BenchDetail>) : null))
      .then((detail) => {
        if (detail) setSelected(summaryOf(detail));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [linkedBench]);

  function close() {
    setSelected(null);
    if (linkedBench) {
      setSearchParams(
        (params) => {
          params.delete("bench");
          return params;
        },
        { replace: true },
      );
    }
  }

  /** Keeps the marker in step with what the drawer learnt: new counts, or gone from the map. */
  function benchChanged(id: string, detail: BenchDetail | null) {
    if (detail?.status === "published") {
      map.current?.updateBench(id, {
        visitCount: detail.visitCount,
        lastVisited: detail.lastVisited,
        missing: detail.missing,
      });
      return;
    }
    map.current?.updateBench(id, null);
    // No longer available at all: close the drawer. An admin may keep looking at a bench that is gone.
    if (!detail)
      setSelected((current) => (current?.id === id ? null : current));
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <AppHeader floating />

      <BenchMap
        ref={map}
        selectedId={selected?.id ?? null}
        onSelect={setSelected}
        initialCentre={initialCentre}
      />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {signedIn ? (
          <Button
            size="xl"
            className="pointer-events-auto h-13 rounded-full px-6 shadow-lg"
            render={<Link to="/add" />}
          >
            <CameraIcon />
            Add a bench
          </Button>
        ) : (
          <Button
            size="xl"
            className="pointer-events-auto h-13 rounded-full px-6 shadow-lg"
            render={<a href="/auth/google" />}
          >
            <CameraIcon />
            Sign in to add a bench
          </Button>
        )}
      </div>

      <BenchDrawer bench={selected} onClose={close} onChanged={benchChanged} />
    </div>
  );
}

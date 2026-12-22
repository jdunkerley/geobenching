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

/** The bench open in the drawer, with what the map knew about it (null when it was opened from a link). */
type Selection = { id: string; summary: BenchSummary | null };

export default function Home() {
  const signedIn = useUser() !== null;
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCentre = parseCentre(searchParams.get("at"));
  const linkedBench = searchParams.get("bench");
  const [selected, setSelected] = useState<Selection | null>(null);
  const map = useRef<BenchMapHandle>(null);

  // `/?bench=<id>` opens that bench's drawer, for example from the review queue after "Mark as gone". The drawer
  // loads it like any other bench: "Try again" if it cannot be loaded, and closed again if the detail API answers
  // 404 (a bench the viewer may not see).
  useEffect(() => {
    if (!linkedBench) return;
    setSelected((current) =>
      current?.id === linkedBench
        ? current
        : { id: linkedBench, summary: null },
    );
  }, [linkedBench]);

  function dropLink() {
    if (!linkedBench) return;
    setSearchParams(
      (params) => {
        params.delete("bench");
        return params;
      },
      { replace: true },
    );
  }

  function close() {
    setSelected(null);
    dropLink();
  }

  /** A marker picked on the map replaces whatever the link opened. */
  function select(bench: BenchSummary) {
    setSelected({ id: bench.id, summary: bench });
    dropLink();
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
    // No longer available at all: close the drawer (and forget the link to it). An admin may keep looking at a
    // bench that is gone.
    if (!detail && selected?.id === id) close();
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      {/* Nothing behind the open drawer can take focus, even between frames of its focus trap. */}
      <div className="contents" inert={selected !== null}>
        <AppHeader floating />

        <BenchMap
          ref={map}
          selectedId={selected?.id ?? null}
          onSelect={select}
          initialCentre={initialCentre}
        />

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-2 p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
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
          {/* Each link is padded to a 32px-high target; signing in is agreement to the terms, so say so beside it. */}
          <nav
            aria-label="Legal"
            className="pointer-events-auto flex flex-wrap items-center justify-center rounded-2xl bg-background/80 px-1 text-center text-muted-foreground text-xs backdrop-blur"
          >
            {!signedIn && (
              <span className="ps-2">By signing in you agree to the</span>
            )}
            <Link
              to="/terms"
              className="px-2 py-2 underline-offset-2 hover:underline"
            >
              {signedIn ? "Terms" : "terms"}
            </Link>
            {!signedIn && <span>and</span>}
            <Link
              to="/privacy"
              className="px-2 py-2 underline-offset-2 hover:underline"
            >
              {signedIn ? "Privacy" : "privacy policy"}
            </Link>
          </nav>
        </div>
      </div>

      <BenchDrawer
        benchId={selected?.id ?? null}
        summary={selected?.summary ?? null}
        onClose={close}
        onChanged={benchChanged}
      />
    </div>
  );
}

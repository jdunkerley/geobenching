import { CameraIcon, FlagIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AppHeader } from "~/components/app-header";
import { BenchMap, type BenchSummary } from "~/components/bench-map";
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
import { Textarea } from "~/components/ui/textarea";
import { parseCentre } from "~/lib/bbox";
import { formatMonth } from "~/lib/format";
import { useUser } from "~/lib/session";

export function meta() {
  return [
    { title: "GeoBenching" },
    { name: "description", content: "A map of benches, one photo at a time." },
  ];
}

type ReportState = "closed" | "open" | "sending" | "sent" | "failed";

export default function Home() {
  const signedIn = useUser() !== null;
  const [searchParams] = useSearchParams();
  const initialCentre = parseCentre(searchParams.get("at"));
  const [selected, setSelected] = useState<BenchSummary | null>(null);
  const [report, setReport] = useState<ReportState>("closed");
  const [reason, setReason] = useState("");
  const selectedIdRef = useRef<string | null>(null);

  function select(bench: BenchSummary | null) {
    selectedIdRef.current = bench?.id ?? null;
    setReport("closed");
    setReason("");
    setSelected(bench);
  }

  async function sendReport() {
    if (!selected || !reason.trim()) return;
    const id = selected.id;
    setReport("sending");
    const res = await fetch(`/api/benches/${id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    }).catch(() => null);
    if (selectedIdRef.current !== id) return;
    setReport(res?.ok ? "sent" : "failed");
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <AppHeader floating />

      <BenchMap
        selectedId={selected?.id ?? null}
        onSelect={select}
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

      <Drawer
        open={selected !== null}
        onOpenChange={(open) => !open && select(null)}
      >
        <DrawerPopup showBar className="mx-auto max-w-lg">
          {selected && (
            <>
              <DrawerPanel className="pt-7! pb-0!">
                <img
                  src={`/photos/${selected.photoKey}/main`}
                  alt={selected.note ?? "A bench"}
                  className="aspect-4/3 w-full rounded-xl bg-muted object-cover"
                />
              </DrawerPanel>
              <DrawerHeader>
                <DrawerTitle>{selected.note ?? "A bench"}</DrawerTitle>
                <DrawerDescription>
                  Added by {selected.displayName}, {formatMonth(selected.added)}
                </DrawerDescription>
              </DrawerHeader>
              {signedIn && (
                <DrawerFooter>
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
                        placeholder="What is wrong with this bench?"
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
                          onClick={sendReport}
                        >
                          Send report
                        </Button>
                      </div>
                    </div>
                  )}
                </DrawerFooter>
              )}
            </>
          )}
        </DrawerPopup>
      </Drawer>
    </div>
  );
}

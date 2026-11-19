import { CameraIcon, FlagIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { AppHeader } from "~/components/app-header";
import { BenchPhoto } from "~/components/bench-photo";
import { MapView } from "~/components/map-view";
import { Button } from "~/components/ui/button";
import { Drawer, DrawerDescription, DrawerFooter, DrawerHeader, DrawerPanel, DrawerPopup, DrawerTitle } from "~/components/ui/drawer";
import { benches, formatMonth } from "~/mock/data";
import { useMockSession } from "~/mock/session";

export function meta() {
  return [{ title: "GeoBenching" }, { name: "description", content: "A map of benches, one photo at a time." }];
}

export default function Home() {
  const { signedIn, setSignedIn } = useMockSession();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reported, setReported] = useState(false);
  const selected = benches.find((bench) => bench.id === selectedId) ?? null;

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <AppHeader floating />

      <MapView
        center={{ lat: 51.515, lng: -0.115 }}
        zoom={11.3}
        points={benches}
        selectedId={selectedId}
        onSelect={(id) => {
          setReported(false);
          setSelectedId(id);
        }}
      />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {signedIn ? (
          <Button size="xl" className="pointer-events-auto h-13 rounded-full px-6 shadow-lg" render={<Link to="/add" />}>
            <CameraIcon />
            Add a bench
          </Button>
        ) : (
          <Button size="xl" className="pointer-events-auto h-13 rounded-full px-6 shadow-lg" onClick={() => setSignedIn(true)}>
            <CameraIcon />
            Sign in to add a bench
          </Button>
        )}
      </div>

      <Drawer open={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <DrawerPopup showBar className="mx-auto max-w-lg">
          {selected && (
            <>
              <DrawerPanel className="pt-7! pb-0!">
                <BenchPhoto hue={selected.hue} className="aspect-4/3 w-full" />
              </DrawerPanel>
              <DrawerHeader>
                <DrawerTitle>{selected.note ?? "A bench"}</DrawerTitle>
                <DrawerDescription>
                  Added by {selected.displayName}, {formatMonth(selected.added)}
                </DrawerDescription>
              </DrawerHeader>
              {signedIn && (
                <DrawerFooter>
                  <Button variant="ghost" size="sm" disabled={reported} onClick={() => setReported(true)}>
                    <FlagIcon />
                    {reported ? "Reported, thank you" : "Report this bench"}
                  </Button>
                </DrawerFooter>
              )}
            </>
          )}
        </DrawerPopup>
      </Drawer>
    </div>
  );
}

import { CheckIcon, CircleCheckIcon, EllipsisIcon, FlagIcon, ShieldAlertIcon, UserXIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { AppHeader } from "~/components/app-header";
import { BenchPhoto } from "~/components/bench-photo";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardFooter, CardPanel } from "~/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { queue as initialQueue } from "~/mock/data";

export function meta() {
  return [{ title: "Review queue · GeoBenching" }];
}

export default function Admin() {
  const [queue, setQueue] = useState(initialQueue);
  const remove = (id: string) => setQueue((current) => current.filter((item) => item.id !== id));

  return (
    <div className="min-h-dvh">
      <AppHeader title="Review queue" />
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-5">
        <p className="text-muted-foreground text-sm">
          {queue.length === 1 ? "1 bench is" : `${queue.length} benches are`} waiting for a decision.
        </p>

        {queue.length === 0 && (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheckIcon />
              </EmptyMedia>
              <EmptyTitle>All clear</EmptyTitle>
              <EmptyDescription>Nothing is waiting for review.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {queue.map((item) => (
          <Card key={item.id}>
            <CardPanel className="flex flex-col gap-3">
              <BenchPhoto hue={item.hue} className="aspect-4/3 w-full" />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{item.note ?? "No note"}</p>
                  <p className="text-muted-foreground text-sm">
                    Added by {item.ownerName}, {item.added}
                  </p>
                </div>
                <Menu>
                  <MenuTrigger render={<Button aria-label="More actions" size="icon" variant="ghost" />}>
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem variant="destructive" onClick={() => remove(item.id)}>
                      <UserXIcon />
                      Ban {item.ownerName} and reject all their benches
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </div>

              {item.reports.length > 0 ? (
                <Alert variant="error">
                  <FlagIcon />
                  <AlertTitle>Reported {item.reports.length} times</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc ps-4">
                      {item.reports.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : (
                <Alert variant="warning">
                  <ShieldAlertIcon />
                  <AlertTitle>Held by the automated check</AlertTitle>
                  <AlertDescription>{item.heldBecause}</AlertDescription>
                </Alert>
              )}
            </CardPanel>
            <CardFooter className="grid grid-cols-2 gap-2">
              <Button variant="destructive-outline" onClick={() => remove(item.id)}>
                <XIcon />
                Reject
              </Button>
              <Button onClick={() => remove(item.id)}>
                <CheckIcon />
                Approve
              </Button>
            </CardFooter>
          </Card>
        ))}
      </main>
    </div>
  );
}

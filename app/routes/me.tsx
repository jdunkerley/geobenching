import { CameraIcon, ImageOffIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { AppHeader } from "~/components/app-header";
import { BenchPhoto } from "~/components/bench-photo";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardPanel, CardTitle } from "~/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { type BenchStatus, type MyBench, myBenches } from "~/mock/data";
import { useUser } from "~/lib/session";

export function meta() {
  return [{ title: "My benches · GeoBenching" }];
}

const STATUS: Record<BenchStatus, { label: string; variant: "success" | "warning" | "error" }> = {
  published: { label: "On the map", variant: "success" },
  pending: { label: "Waiting for review", variant: "warning" },
  rejected: { label: "Not accepted", variant: "error" },
};

function ConfirmDelete({ trigger, title, description, action, onConfirm }: { trigger: React.ReactElement; title: string; description: string; action: string; onConfirm: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
          <AlertDialogClose render={<Button variant="destructive" />} onClick={onConfirm}>
            {action}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function BenchRow({ bench, onDelete }: { bench: MyBench; onDelete: () => void }) {
  const status = STATUS[bench.status];
  return (
    <li className="flex gap-3 py-4">
      {bench.status === "rejected" ? (
        <div className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl bg-muted text-muted-foreground text-xs">
          <ImageOffIcon className="size-5" />
          Removed
        </div>
      ) : (
        <BenchPhoto hue={bench.hue} className="size-20 shrink-0" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          <span className="text-muted-foreground text-xs">{bench.added}</span>
        </div>
        <p className="truncate font-medium text-sm">{bench.note ?? "No note"}</p>
        {bench.reason && <p className="text-muted-foreground text-sm">{bench.reason}</p>}
      </div>
      <ConfirmDelete
        trigger={
          <Button aria-label="Delete bench" size="icon" variant="ghost">
            <Trash2Icon />
          </Button>
        }
        title="Delete this bench?"
        description="The bench and its photo will be removed from the map. This cannot be undone."
        action="Delete bench"
        onConfirm={onDelete}
      />
    </li>
  );
}

export default function Me() {
  const displayName = useUser()?.displayName ?? "";
  const setDisplayName = (_name: string) => {};
  const setSignedIn = (_value: boolean) => {};
  const [name, setName] = useState(displayName);
  const [saved, setSaved] = useState(false);
  const [list, setList] = useState(myBenches);

  return (
    <div className="min-h-dvh">
      <AppHeader title="My benches" />
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-5">
        <Card>
          <CardHeader>
            <CardTitle>Display name</CardTitle>
            <CardDescription>Shown publicly next to the benches you add.</CardDescription>
          </CardHeader>
          <CardPanel>
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setDisplayName(name.trim() || displayName);
                setSaved(true);
              }}
            >
              <Field className="flex-1">
                <FieldLabel className="sr-only">Display name</FieldLabel>
                <Input
                  value={name}
                  maxLength={40}
                  required
                  onChange={(event) => {
                    setName(event.target.value);
                    setSaved(false);
                  }}
                />
                {saved && <FieldDescription>Saved.</FieldDescription>}
              </Field>
              <Button type="submit" variant="outline" className={saved ? "mb-7" : undefined}>
                Save
              </Button>
            </form>
          </CardPanel>
        </Card>

        <section>
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold text-lg">
              Benches <span className="font-normal text-muted-foreground">{list.length}</span>
            </h2>
            <Button size="sm" render={<Link to="/add" />}>
              <CameraIcon />
              Add a bench
            </Button>
          </div>
          {list.length === 0 ? (
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CameraIcon />
                </EmptyMedia>
                <EmptyTitle>No benches yet</EmptyTitle>
                <EmptyDescription>Find a good one and add it to the map.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button render={<Link to="/add" />}>Add your first bench</Button>
              </EmptyContent>
            </Empty>
          ) : (
            <ul className="divide-y">
              {list.map((bench) => (
                <BenchRow key={bench.id} bench={bench} onDelete={() => setList((current) => current.filter((b) => b.id !== bench.id))} />
              ))}
            </ul>
          )}
        </section>

        <Card>
          <CardHeader>
            <CardTitle>Delete account</CardTitle>
            <CardDescription>Removes your account, all your benches and all your photos.</CardDescription>
          </CardHeader>
          <CardFooter>
            <ConfirmDelete
              trigger={<Button variant="destructive-outline">Delete my account</Button>}
              title="Delete your account?"
              description="Your account, all your benches and all your photos will be deleted. This cannot be undone."
              action="Delete account"
              onConfirm={() => setSignedIn(false)}
            />
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}

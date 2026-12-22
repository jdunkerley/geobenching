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
import { Button } from "~/components/ui/button";

/** Asks before an action. `tone` "destructive" (the default) is for deletions. */
export function ConfirmDialog({
  trigger,
  title,
  description,
  action,
  onConfirm,
  tone = "destructive",
}: {
  trigger: React.ReactElement;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  tone?: "default" | "destructive";
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            Cancel
          </AlertDialogClose>
          <AlertDialogClose
            render={
              <Button
                variant={tone === "destructive" ? "destructive" : "default"}
              />
            }
            onClick={onConfirm}
          >
            {action}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

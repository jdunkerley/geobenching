import {
  ArmchairIcon,
  ArrowLeftIcon,
  LogOutIcon,
  ShieldCheckIcon,
  UserIcon,
} from "lucide-react";
import { Link, useFetcher } from "react-router";
import { Avatar, AvatarFallback } from "~/components/ui/avatar";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { useUser } from "~/lib/session";
import { cn } from "~/lib/utils";

export function Logo() {
  return (
    <Link
      to="/"
      className="flex items-center gap-2 font-heading font-semibold text-lg tracking-tight"
    >
      <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ArmchairIcon className="size-5" />
      </span>
      GeoBenching
    </Link>
  );
}

function UserMenu() {
  const user = useUser();
  const signOut = useFetcher();

  if (!user) {
    return (
      <Button size="sm" render={<a href="/auth/google" />}>
        Sign in with Google
      </Button>
    );
  }

  return (
    <Menu>
      <MenuTrigger
        aria-label="Account menu"
        className="cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <Avatar>
          <AvatarFallback className="bg-primary/10 font-semibold text-primary">
            {user.displayName.slice(0, 1).toUpperCase()}
          </AvatarFallback>
        </Avatar>
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-48">
        <MenuItem render={<Link to="/me" />}>
          <UserIcon />
          My benches
        </MenuItem>
        {user.role === "admin" && (
          <MenuItem render={<Link to="/admin" />}>
            <ShieldCheckIcon />
            Review queue
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem
          onClick={() =>
            signOut.submit(null, { method: "post", action: "/auth/logout" })
          }
        >
          <LogOutIcon />
          Sign out
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** Floating over the map on the home page; a normal sticky bar with a back button elsewhere. */
export function AppHeader({
  floating = false,
  title,
}: {
  floating?: boolean;
  title?: string;
}) {
  if (floating) {
    return (
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 p-3">
        <div className="pointer-events-auto mx-auto flex h-14 max-w-3xl items-center justify-between rounded-2xl border bg-background/90 px-3 shadow-lg/5 backdrop-blur">
          <Logo />
          <UserMenu />
        </div>
      </header>
    );
  }

  return (
    <header
      className={cn(
        "sticky top-0 z-10 border-b bg-background/90 backdrop-blur",
      )}
    >
      <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-3">
        <Button
          aria-label="Back to the map"
          size="icon"
          variant="ghost"
          render={<Link to="/" />}
        >
          <ArrowLeftIcon />
        </Button>
        <h1 className="flex-1 font-heading font-semibold text-lg">{title}</h1>
        <UserMenu />
      </div>
    </header>
  );
}

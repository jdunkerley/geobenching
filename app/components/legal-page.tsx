import type { ReactNode } from "react";
import { Link } from "react-router";
import { AppHeader } from "~/components/app-header";

export const LEGAL_UPDATED = "22 December 2026";
export const CONTACT_URL = "https://github.com/jdunkerley/geobenching/issues";

/** The shared frame for the privacy policy and the terms: a readable column of headed sections. */
export function LegalPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh">
      <AppHeader title={title} />
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6 text-sm leading-relaxed [&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_li]:ms-5 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1">
        <p className="text-muted-foreground">Last updated {LEGAL_UPDATED}</p>
        {children}
        <p className="border-t pt-4 text-muted-foreground">
          See also the <Link to="/privacy">privacy policy</Link> and the{" "}
          <Link to="/terms">terms of use</Link>.
        </p>
      </main>
    </div>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    // scroll-mt clears the sticky header when the section is linked to by its id.
    <section id={id} className="flex scroll-mt-20 flex-col gap-2">
      <h2 className="font-heading font-semibold text-base">{title}</h2>
      {children}
    </section>
  );
}

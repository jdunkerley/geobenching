/** "2026-11" -> "November 2026" */
export function formatMonth(added: string): string {
  const [year, month] = added.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Added by Ada, November 2026 · 4 visits". The visit part only once someone has visited. */
export function describeBench(b: {
  displayName: string;
  added: string;
  visitCount: number;
}): string {
  const added = `Added by ${b.displayName}, ${formatMonth(b.added)}`;
  if (b.visitCount === 0) return added;
  return `${added} · ${b.visitCount} ${b.visitCount === 1 ? "visit" : "visits"}`;
}

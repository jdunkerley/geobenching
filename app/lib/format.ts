/** "2026-11" -> "November 2026" */
export function formatMonth(added: string): string {
  const [year, month] = added.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Added by Ada, November 2026 · Visited by 4, last in March 2027". The visit part only once someone has visited. */
export function describeBench(b: {
  displayName: string;
  added: string;
  visitCount: number;
  lastVisited: string | null;
}): string {
  const added = `Added by ${b.displayName}, ${formatMonth(b.added)}`;
  if (b.visitCount === 0 || !b.lastVisited) return added;
  return `${added} · Visited by ${b.visitCount}, last in ${formatMonth(b.lastVisited)}`;
}

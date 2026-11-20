/** "2026-11" -> "November 2026" */
export function formatMonth(added: string): string {
  const [year, month] = added.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

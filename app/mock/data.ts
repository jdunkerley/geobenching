// Mock data for the design mockups. Replaced by real loaders when the app is built.

export type BenchStatus = "published" | "pending" | "rejected";

export interface MockBench {
  id: string;
  lat: number;
  lng: number;
  note: string | null;
  displayName: string;
  added: string; // YYYY-MM
  hue: number; // drives the placeholder photo colour
}

export const benches: MockBench[] = [
  { id: "b1", lat: 51.5079, lng: -0.1657, note: "Looks over the Serpentine. Best at sunrise.", displayName: "Ada", added: "2026-11", hue: 150 },
  { id: "b2", lat: 51.5033, lng: -0.1195, note: "Right by the river, good for people-watching.", displayName: "Grace", added: "2026-10", hue: 205 },
  { id: "b3", lat: 51.5313, lng: -0.157, note: "Quiet corner of Regent's Park.", displayName: "Ada", added: "2026-10", hue: 95 },
  { id: "b4", lat: 51.5609, lng: -0.1633, note: "Parliament Hill. The whole skyline.", displayName: "Tom", added: "2026-09", hue: 30 },
  { id: "b5", lat: 51.4769, lng: -0.0005, note: null, displayName: "Grace", added: "2026-09", hue: 265 },
  { id: "b6", lat: 51.5136, lng: -0.0984, note: "Memorial bench behind St Paul's.", displayName: "Priya", added: "2026-08", hue: 340 },
  { id: "b7", lat: 51.4826, lng: -0.1653, note: "Battersea Park, by the boating lake.", displayName: "Tom", added: "2026-08", hue: 175 },
  { id: "b8", lat: 51.5416, lng: -0.0586, note: "Canal-side, watch for cyclists.", displayName: "Priya", added: "2026-07", hue: 60 },
];

export interface MyBench {
  id: string;
  note: string | null;
  status: BenchStatus;
  reason: string | null;
  added: string; // YYYY-MM-DD
  hue: number;
}

export const myBenches: MyBench[] = [
  { id: "m1", note: "Looks over the Serpentine. Best at sunrise.", status: "published", reason: null, added: "2026-11-18", hue: 150 },
  { id: "m2", note: "Outside the café", status: "pending", reason: "The photo may show people or number plates, so it is waiting for review.", added: "2026-11-17", hue: 20 },
  { id: "m3", note: "Quiet corner of Regent's Park.", status: "published", reason: null, added: "2026-10-30", hue: 95 },
  { id: "m4", note: null, status: "rejected", reason: "The photo appears to contain inappropriate content.", added: "2026-10-12", hue: 0 },
];

export interface QueueItem {
  id: string;
  ownerName: string;
  note: string | null;
  heldBecause: string;
  reports: string[];
  added: string;
  hue: number;
}

export const queue: QueueItem[] = [
  { id: "q1", ownerName: "Sam", note: "Outside the café", heldBecause: "The photo may show people or number plates, so it is waiting for review.", reports: [], added: "2026-11-17", hue: 20 },
  { id: "q2", ownerName: "Jo", note: "My favourite", heldBecause: "We could not see a bench in the photo, so it is waiting for review.", reports: [], added: "2026-11-16", hue: 280 },
  { id: "q3", ownerName: "Tom", note: "Canal-side, watch for cyclists.", heldBecause: "Reported by users.", reports: ["This is someone's front garden", "Not a public bench"], added: "2026-11-15", hue: 60 },
];

export function formatMonth(added: string): string {
  const [year, month] = added.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

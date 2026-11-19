// Mock data for the design mockups. Replaced by real loaders when the app is built.

export type BenchStatus = "published" | "pending" | "rejected";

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

import { ArmchairIcon } from "lucide-react";
import { cn } from "~/lib/utils";

/** Placeholder for a bench photo in the mockups: a tinted block, not a real image. */
export function BenchPhoto({ hue, className }: { hue: number; className?: string }) {
  return (
    <div
      aria-label="Bench photo placeholder"
      role="img"
      className={cn("flex items-center justify-center overflow-hidden rounded-xl", className)}
      style={{
        background: `linear-gradient(160deg, oklch(0.9 0.06 ${hue}) 0%, oklch(0.74 0.11 ${hue}) 100%)`,
        color: `oklch(0.4 0.09 ${hue})`,
      }}
    >
      <ArmchairIcon className="size-1/4 max-h-16 min-h-5 opacity-60" strokeWidth={1.5} />
    </div>
  );
}

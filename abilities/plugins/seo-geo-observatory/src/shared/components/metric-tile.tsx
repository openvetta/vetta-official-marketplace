import { cn } from "@vetta-org/ui";

export interface MetricTileProps {
  label: string;
  value: string | number;
  suffix?: string;
  progress?: number | null;
  caption?: string;
  tone?: "neutral" | "success" | "warn" | "danger";
}

function progressTone(progress: number | null | undefined, tone?: MetricTileProps["tone"]): string {
  if (tone === "danger") return "bg-destructive";
  if (tone === "warn") return "bg-amber-500";
  if (tone === "success") return "bg-emerald-500";
  if (progress === null || progress === undefined) return "bg-muted-foreground/30";
  if (progress >= 80) return "bg-emerald-500";
  if (progress >= 60) return "bg-amber-500";
  return "bg-destructive";
}

/** Borderless Vetta-style typographic metric surface with generous whitespace and subtle bar. */
export function MetricTile({ label, value, suffix, progress, caption, tone }: MetricTileProps) {
  const clamped = progress === null || progress === undefined ? 0 : Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <div className="rounded-2xl bg-card px-5 py-4 flex flex-col gap-2.5 min-w-0">
      <span className="text-[12px] font-medium text-muted-foreground truncate">{label}</span>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[28px] leading-none font-semibold tracking-tight tabular-nums text-foreground">
          {value}
        </span>
        {suffix ? <span className="text-[12px] text-muted-foreground">{suffix}</span> : null}
      </div>
      {progress !== undefined ? (
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full transition-all duration-300", progressTone(progress, tone))}
            style={{ width: progress === null ? "0%" : `${clamped}%` }}
          />
        </div>
      ) : null}
      {caption ? <span className="text-[11px] text-muted-foreground truncate">{caption}</span> : null}
    </div>
  );
}

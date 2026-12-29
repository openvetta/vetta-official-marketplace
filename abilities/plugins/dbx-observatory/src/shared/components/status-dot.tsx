import type { ReactElement } from "react";

export type StatusTone = "ok" | "error" | "muted" | "active";

const TONE_CLASS: Record<StatusTone, string> = {
  ok: "bg-primary",
  error: "bg-destructive",
  muted: "bg-muted-foreground/40",
  active: "bg-primary animate-pulse",
};

export function StatusDot({ tone }: { tone: StatusTone }): ReactElement {
  return <span aria-hidden="true" className={`inline-block size-1.5 shrink-0 rounded-full ${TONE_CLASS[tone]}`} />;
}

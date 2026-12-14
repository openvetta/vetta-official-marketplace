import { type ReactElement } from "react";
import { Spin } from "./spin";

const TONE = {
  good: "text-emerald-500",
  warning: "text-amber-500",
  bad: "text-destructive",
  idle: "text-muted-foreground/60"
} as const;

export type StatusTone = keyof typeof TONE;

/** The coloured dot in front of a state label; a spinner while that state is still changing. */
export function StatusDot({ tone, working = false }: { tone: StatusTone; working?: boolean }): ReactElement {
  return (
    <span className={`inline-flex h-3 w-3 shrink-0 items-center justify-center ${TONE[tone]}`} aria-hidden="true">
      {working ? <Spin /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    </span>
  );
}

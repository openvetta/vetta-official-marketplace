import type { ReactElement } from "react";
import { TONE_FILL, type Tone } from "../state/container-tone";

/** `value` from 0 to 1. */
export function MeterBar({ value, tone = "busy", label }: { value: number; tone?: Tone; label: string }): ReactElement {
  const percent = Math.round(Math.min(Math.max(value, 0), 1) * 100);
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.08]">
      <div className={`h-full rounded-full transition-[width] duration-500 ${TONE_FILL[tone]}`} style={{ width: `${percent}%` }} />
    </div>
  );
}

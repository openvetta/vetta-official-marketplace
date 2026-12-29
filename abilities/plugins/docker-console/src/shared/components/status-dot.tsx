import type { ReactElement } from "react";
import { TONE_FILL, type Tone } from "../state/container-tone";

export function StatusDot({ tone, label }: { tone: Tone; label?: string }): ReactElement {
  return (
    <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} title={label} className="relative inline-flex size-1.5 shrink-0">
      {tone === "danger" || tone === "busy" ? <span className={`absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping ${TONE_FILL[tone]}`} /> : null}
      <span className={`relative size-1.5 rounded-full ${TONE_FILL[tone]}`} />
    </span>
  );
}

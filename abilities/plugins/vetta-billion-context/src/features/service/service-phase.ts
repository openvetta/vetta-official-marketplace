import type { PluginServicePhase } from "@vetta-org/plugin-sdk";
import type { StatusTone } from "../../shared/components/status-dot";

const IN_TRANSITION: ReadonlySet<PluginServicePhase> = new Set(["installing", "starting", "stopping"]);

/** The service is between two resting states, so its controls should wait. */
export function isInTransition(phase: PluginServicePhase): boolean {
  return IN_TRANSITION.has(phase);
}

/** A resting state the user can start the service from. */
export function canStartFrom(phase: PluginServicePhase): boolean {
  return phase === "stopped" || phase === "failed" || phase === "disabled";
}

export function phaseTone(phase: PluginServicePhase): StatusTone {
  if (phase === "ready") return "good";
  if (phase === "failed") return "bad";
  return "idle";
}

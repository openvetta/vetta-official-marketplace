import type { ContainerSummary } from "../../domain/docker-types";

export type Tone = "ok" | "warn" | "danger" | "busy" | "off";

const CRASH_RESTARTS = 3;
const CRASH_WINDOW_MS = 60_000;

/** Running again after several restarts, but not long enough to call it recovered. */
export function isCrashLooping(container: ContainerSummary, now = Date.now()): boolean {
  if (container.state !== "running" || container.restartCount < CRASH_RESTARTS) return false;
  const startedAt = container.startedAt ? Date.parse(container.startedAt) : Number.NaN;
  return Number.isFinite(startedAt) && now - startedAt < CRASH_WINDOW_MS;
}

/** A non-zero exit is only a problem when nobody asked for it: 137 and 143 are how `docker stop` ends a process. */
export function containerTone(container: ContainerSummary, now = Date.now()): Tone {
  if (container.state === "dead" || container.oomKilled) return "danger";
  if (container.state === "restarting" || isCrashLooping(container, now)) return "danger";
  if (container.state === "running") return container.health === "unhealthy" ? "danger" : container.health === "starting" ? "busy" : "ok";
  if (container.state === "paused") return "warn";
  return container.state === "exited" && ![0, 130, 137, 143].includes(container.exitCode) ? "warn" : "off";
}

export const TONE_TEXT: Record<Tone, string> = {
  ok: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-600 dark:text-amber-400",
  danger: "text-red-600 dark:text-red-400",
  busy: "text-sky-600 dark:text-sky-400",
  off: "text-muted-foreground"
};

export const TONE_FILL: Record<Tone, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  danger: "bg-red-500",
  busy: "bg-sky-500",
  off: "bg-foreground/20"
};

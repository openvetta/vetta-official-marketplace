import type { ContainerSummary } from "../../../domain/docker-types";
import { containerTone, isCrashLooping, type Tone } from "../../../shared/state/container-tone";

export interface ContainerStatus {
  tone: Tone;
  key: string;
  params?: Record<string, string | number>;
}

/** One status label for the list, the detail header and the project panel, matching the dot color. */
export function containerStatus(container: ContainerSummary, now = Date.now()): ContainerStatus {
  const tone = containerTone(container, now);
  if (isCrashLooping(container, now)) return { tone: "danger", key: "containers.state.crashLoop" };
  if (container.state === "running") {
    if (container.health === "unhealthy") return { tone: "danger", key: "containers.health.unhealthy" };
    if (container.health === "starting") return { tone: "busy", key: "containers.health.starting" };
  }
  if (container.state === "exited") {
    return { tone, key: "containers.exitedWithCode", params: { code: container.exitCode } };
  }
  return { tone, key: `containers.state.${container.state}` };
}

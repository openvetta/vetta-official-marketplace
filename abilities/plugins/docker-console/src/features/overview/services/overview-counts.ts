import type { ContainerSummary } from "../../../domain/docker-types";
import type { Incident } from "../../../domain/incident-types";
import { containerTone } from "../../../shared/state/container-tone";

export interface OverviewCounts {
  running: number;
  stopped: number;
  problems: number;
}

/**
 * `problems` is the union of danger containers and containers with an open incident, counted once
 * per container. Waiting approvals are requests, not a container state, so they are not counted here.
 */
export function countContainers(containers: readonly ContainerSummary[], incidents: readonly Incident[] = []): OverviewCounts {
  let running = 0;
  let stopped = 0;
  const dangerIds = new Set<string>();
  const dangerNames = new Set<string>();
  const problemKeys = new Set<string>();
  for (const container of containers) {
    if (container.state === "running" || container.state === "paused" || container.state === "restarting") running += 1;
    else stopped += 1;
    if (containerTone(container) === "danger") {
      dangerIds.add(container.id);
      dangerNames.add(container.name);
      problemKeys.add(`id:${container.id}`);
    }
  }
  for (const incident of incidents) {
    if (incident.status !== "open") continue;
    if (dangerIds.has(incident.containerId) || dangerNames.has(incident.containerName)) continue;
    const key = incident.containerId ? `id:${incident.containerId}` : `name:${incident.containerName}`;
    if (problemKeys.has(key)) continue;
    problemKeys.add(key);
    dangerNames.add(incident.containerName);
  }
  return { running, stopped, problems: problemKeys.size };
}

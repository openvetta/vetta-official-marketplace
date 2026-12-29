import type { ContainerSummary } from "../../../domain/docker-types";
import { containerTone } from "../../../shared/state/container-tone";

export type ContainerFilter = "all" | "running" | "problem";

export interface ContainerGroup {
  /** Compose project name, or null for containers started outside Compose. */
  projectName: string | null;
  workingDir: string | null;
  containers: ContainerSummary[];
}

/** Anything a user should look at: unhealthy, restarting, dead, OOM or an unexpected exit. */
export function isProblem(container: ContainerSummary): boolean {
  const tone = containerTone(container);
  return tone === "danger" || tone === "warn";
}

export function isRunning(container: ContainerSummary): boolean {
  return container.state === "running" || container.state === "paused" || container.state === "restarting";
}

export function matchesQuery(container: ContainerSummary, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    container.name,
    container.image,
    container.compose?.project ?? "",
    container.compose?.service ?? ""
  ];
  return haystack.some((value) => value.toLowerCase().includes(needle));
}

export function filterContainers(containers: readonly ContainerSummary[], filter: ContainerFilter, query: string): ContainerSummary[] {
  return containers.filter((container) => {
    if (filter === "running" && !isRunning(container)) return false;
    if (filter === "problem" && !isProblem(container)) return false;
    return matchesQuery(container, query);
  });
}

/** Compose groups by name, with ungrouped containers collected in one group at the end. */
export function groupContainers(containers: readonly ContainerSummary[]): ContainerGroup[] {
  const projects = new Map<string, ContainerGroup>();
  const standalone: ContainerSummary[] = [];
  for (const container of containers) {
    const compose = container.compose;
    if (!compose) {
      standalone.push(container);
      continue;
    }
    const known = projects.get(compose.project);
    if (known) {
      known.containers.push(container);
    } else {
      projects.set(compose.project, {
        projectName: compose.project,
        workingDir: compose.workingDir,
        containers: [container]
      });
    }
  }
  const groups = [...projects.values()].sort((left, right) => (left.projectName ?? "").localeCompare(right.projectName ?? ""));
  for (const group of groups) group.containers.sort((left, right) => left.name.localeCompare(right.name));
  if (standalone.length) {
    standalone.sort((left, right) => left.name.localeCompare(right.name));
    groups.push({ projectName: null, workingDir: null, containers: standalone });
  }
  return groups;
}

export function groupSummary(group: ContainerGroup): { total: number; running: number; problems: number; canStart: boolean; canStop: boolean } {
  let running = 0;
  let problems = 0;
  let canStart = false;
  let canStop = false;
  for (const container of group.containers) {
    if (isRunning(container)) running += 1;
    if (isProblem(container)) problems += 1;
    if (container.state === "exited" || container.state === "created") canStart = true;
    if (container.state === "running" || container.state === "paused" || container.state === "restarting") canStop = true;
  }
  return { total: group.containers.length, running, problems, canStart, canStop };
}

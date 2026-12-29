import type { ContainerSummary } from "../../../domain/docker-types";
import type { Incident, IncidentKind } from "../../../domain/incident-types";
import type { OperationRecord } from "../../../domain/operation-gate";
import { containerTone, isCrashLooping } from "../../../shared/state/container-tone";

export type ContainerDangerReason = "unhealthy" | "oom" | "restarting" | "dead" | "exited" | "unknown";

export type AttentionItem =
  | { kind: "incident"; id: string; containerId: string; containerName: string; incidentKind: IncidentKind; occurrences: number; at: number }
  | { kind: "operation"; id: string; containerId: string | null; containerName: string; command: string; reason: string; actor: OperationRecord["actor"]["kind"]; at: number }
  | { kind: "container"; id: string; containerId: string; containerName: string; reason: ContainerDangerReason; exitCode: number; at: number };

export function dangerReason(container: ContainerSummary): ContainerDangerReason {
  if (container.health === "unhealthy") return "unhealthy";
  if (container.oomKilled) return "oom";
  if (container.state === "restarting" || isCrashLooping(container)) return "restarting";
  if (container.state === "dead") return "dead";
  if (container.state === "exited") return "exited";
  return "unknown";
}

/**
 * Everything that wants a look, most specific first, with one row per container: an open incident
 * or waiting operation already covers its container, so the container itself is not listed again.
 */
export function buildAttentionItems(
  incidents: readonly Incident[],
  records: readonly OperationRecord[],
  containers: readonly ContainerSummary[]
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const byName = new Map(containers.map((container) => [container.name, container] as const));

  const claim = (id: string | null, name: string | null): boolean => {
    if ((id && seenIds.has(id)) || (name && seenNames.has(name))) return false;
    if (id) seenIds.add(id);
    if (name) seenNames.add(name);
    return true;
  };

  for (const incident of incidents) {
    if (incident.status !== "open") continue;
    if (!claim(incident.containerId, incident.containerName)) continue;
    items.push({
      kind: "incident",
      id: incident.id,
      containerId: incident.containerId,
      containerName: incident.containerName,
      incidentKind: incident.kind,
      occurrences: incident.occurrences,
      at: incident.lastSeenAt
    });
  }

  for (const record of records) {
    if (record.status !== "waiting") continue;
    const target = byName.get(record.target) ?? null;
    if (!claim(target?.id ?? null, target?.name ?? null)) continue;
    items.push({
      kind: "operation",
      id: record.id,
      containerId: target?.id ?? null,
      containerName: target?.name ?? record.target,
      command: record.command,
      reason: record.reason,
      actor: record.actor.kind,
      at: record.requestedAt
    });
  }

  for (const container of containers) {
    if (containerTone(container) !== "danger") continue;
    if (!claim(container.id, container.name)) continue;
    items.push({
      kind: "container",
      id: container.id,
      containerId: container.id,
      containerName: container.name,
      reason: dangerReason(container),
      exitCode: container.exitCode,
      at: container.finishedAt ? Date.parse(container.finishedAt) || 0 : 0
    });
  }

  return items;
}

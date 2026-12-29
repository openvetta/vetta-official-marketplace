import type { ContainerSummary, StatsSample } from "../../../domain/docker-types";

export interface RankedResource {
  container: ContainerSummary;
  sample: StatsSample;
  value: number;
  /** Value relative to the top entry, for a readable bar. */
  ratio: number;
}

function rank(
  containers: readonly ContainerSummary[],
  latest: ReadonlyMap<string, StatsSample>,
  valueOf: (sample: StatsSample) => number,
  limit: number
): RankedResource[] {
  const rows = containers.flatMap((container) => {
    const sample = latest.get(container.id);
    return sample ? [{ container, sample, value: valueOf(sample) }] : [];
  });
  rows.sort((left, right) => right.value - left.value || left.container.name.localeCompare(right.container.name));
  const top = rows.slice(0, limit);
  const ceiling = top[0]?.value ?? 0;
  return top.map((row) => ({ ...row, ratio: ceiling > 0 ? Math.min(Math.max(row.value / ceiling, 0), 1) : 0 }));
}

export function rankByCpu(containers: readonly ContainerSummary[], latest: ReadonlyMap<string, StatsSample>, limit = 5): RankedResource[] {
  return rank(containers, latest, (sample) => sample.cpuPercent, limit);
}

export function rankByMemory(containers: readonly ContainerSummary[], latest: ReadonlyMap<string, StatsSample>, limit = 5): RankedResource[] {
  return rank(containers, latest, (sample) => sample.memoryBytes, limit);
}

import type { EngineInfo, StatsSample } from "../../../domain/docker-types";

export interface SystemPoint {
  at: number;
  cpuPercent: number;
  memoryBytes: number;
}

export interface SystemCapacity {
  cpuPercent: number;
  memoryBytes: number;
}

/** The latest sample of each container, keyed by full container id. */
export function latestSamples(stats: ReadonlyMap<string, readonly StatsSample[]>): Map<string, StatsSample> {
  const latest = new Map<string, StatsSample>();
  for (const [id, samples] of stats) {
    const last = samples[samples.length - 1];
    if (last) latest.set(id, last);
  }
  return latest;
}

/**
 * Sum every container's samples at the same timestamp. Histories differ in length and start time,
 * so index alignment would add unrelated moments together.
 */
export function aggregateSystemSeries(stats: ReadonlyMap<string, readonly StatsSample[]>): SystemPoint[] {
  const byAt = new Map<number, SystemPoint>();
  for (const samples of stats.values()) {
    for (const sample of samples) {
      const existing = byAt.get(sample.at);
      if (existing) {
        existing.cpuPercent += sample.cpuPercent;
        existing.memoryBytes += sample.memoryBytes;
      } else {
        byAt.set(sample.at, { at: sample.at, cpuPercent: sample.cpuPercent, memoryBytes: sample.memoryBytes });
      }
    }
  }
  return [...byAt.values()].sort((left, right) => left.at - right.at);
}

/** Full scale of the machine: all cores busy and all memory used. */
export function systemCapacity(engine: EngineInfo | null): SystemCapacity {
  return {
    cpuPercent: Math.max(engine?.cpus ?? 1, 1) * 100,
    memoryBytes: Math.max(engine?.memoryBytes ?? 1, 1)
  };
}

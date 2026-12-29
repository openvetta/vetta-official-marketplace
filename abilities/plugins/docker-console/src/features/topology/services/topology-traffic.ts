import type { StatsSample } from "../../../domain/docker-types";

export const TRAFFIC_THRESHOLD_BYTES_PER_SECOND = 1024;

/** Bytes per second moved by each container, from the last two samples. Counter resets count as zero. */
export function networkTrafficRates(stats: ReadonlyMap<string, readonly StatsSample[]>): Map<string, number> {
  const rates = new Map<string, number>();
  for (const [id, samples] of stats) {
    const previous = samples[samples.length - 2];
    const last = samples[samples.length - 1];
    if (!previous || !last) continue;
    const seconds = (last.at - previous.at) / 1000;
    if (!(seconds > 0)) continue;
    const rx = Math.max(last.networkRxBytes - previous.networkRxBytes, 0);
    const tx = Math.max(last.networkTxBytes - previous.networkTxBytes, 0);
    const rate = (rx + tx) / seconds;
    if (rate > 0) rates.set(id, rate);
  }
  return rates;
}

export function hasTraffic(rates: ReadonlyMap<string, number>, containerId: string): boolean {
  return (rates.get(containerId) ?? 0) >= TRAFFIC_THRESHOLD_BYTES_PER_SECOND;
}

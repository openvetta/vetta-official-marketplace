import type { StatsSample } from "../../../domain/docker-types";

export interface RatePoint {
  at: number;
  networkRx: number;
  networkTx: number;
  blockRead: number;
  blockWrite: number;
}

/** Counter increase per second; a counter that went backwards counts as zero. */
function rate(current: number, previous: number, seconds: number): number {
  if (seconds <= 0) return 0;
  const delta = current - previous;
  return delta > 0 ? delta / seconds : 0;
}

/** One rate point per sample so the series lines up with the raw stats timeline. */
export function deriveRates(samples: readonly StatsSample[]): RatePoint[] {
  return samples.map((sample, index) => {
    if (index === 0) return { at: sample.at, networkRx: 0, networkTx: 0, blockRead: 0, blockWrite: 0 };
    const previous = samples[index - 1]!;
    const seconds = (sample.at - previous.at) / 1000;
    return {
      at: sample.at,
      networkRx: rate(sample.networkRxBytes, previous.networkRxBytes, seconds),
      networkTx: rate(sample.networkTxBytes, previous.networkTxBytes, seconds),
      blockRead: rate(sample.blockReadBytes, previous.blockReadBytes, seconds),
      blockWrite: rate(sample.blockWriteBytes, previous.blockWriteBytes, seconds)
    };
  });
}

export function memoryRatio(sample: StatsSample | null): number {
  if (!sample || sample.memoryLimitBytes <= 0) return 0;
  return sample.memoryBytes / sample.memoryLimitBytes;
}

export function memoryTone(ratio: number): "danger" | "warn" | "busy" {
  if (ratio >= 0.9) return "danger";
  if (ratio >= 0.75) return "warn";
  return "busy";
}

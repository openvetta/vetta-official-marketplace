import type { ConnectionSummary, OverviewResponse } from "../../service/src/contract";
import { describeFreshness, type Freshness } from "./freshness";

export type BlockingState =
  | "active_wait"
  | "active_wait_without_details"
  | "no_recent_wait"
  | "indeterminate";

export interface BlockingAssessment {
  state: BlockingState;
  /** Readable explanation for the model; tells whether the stored entries are current blocking. */
  message: string;
  lockWaiters: number | null;
  lockSampleAt: number | null;
  metricFreshness: Freshness;
}

/**
 * The blocking capture runs right after the core metric sample of the same collection round,
 * so a snapshot from the round that saw lock waiters is never older than its core sample by
 * more than a few seconds. A snapshot further behind belongs to an earlier round, which means
 * the blocking detail for the latest round was not captured (the capture failed or was skipped).
 */
export const SNAPSHOT_MATCH_TOLERANCE_MS = 5_000;

/** True when the stored snapshot was taken for the same round as the given core sample. */
export function snapshotMatchesSample(
  snapshotCapturedAt: number | null,
  lockSampleAt: number | null,
): boolean {
  if (snapshotCapturedAt === null || lockSampleAt === null) return false;
  return snapshotCapturedAt >= lockSampleAt - SNAPSHOT_MATCH_TOLERANCE_MS;
}

/**
 * Blocking snapshots are only captured when the core metric round sees lock waiters,
 * so an old or missing snapshot does not mean collection stopped. Judge current blocking
 * from the latest `lock_waiters` metric and its sample time instead, and only call the stored
 * entries current blocking when they were captured together with that sample.
 */
export function assessBlocking(
  connection: ConnectionSummary,
  overview: OverviewResponse,
  snapshotCapturedAt: number | null,
  now: number,
): BlockingAssessment {
  const sample = overview.latestSamples[connection.id] ?? null;
  const lockWaiters = sample?.values.lock_waiters ?? null;
  const lockSampleAt = sample?.timestamp ?? null;
  const metricFreshness = describeFreshness(connection.lastSampleAt, now, overview.sampling, "sample", "metrics");
  const hasSnapshot = snapshotCapturedAt !== null;
  const snapshotSuffix = hasSnapshot ? " The blocking entries below are from the latest stored capture." : "";

  if (metricFreshness.status !== "fresh") {
    const reason =
      metricFreshness.status === "stale"
        ? `the latest metric sample is stale (${metricFreshness.ageSec}s old)`
        : "no metric sample has been stored yet";
    const recorded =
      lockWaiters === null ? "No lock_waiters value is available." : `Last recorded lock_waiters was ${lockWaiters}.`;
    return {
      state: "indeterminate",
      message: `Cannot determine current lock blocking: ${reason}. ${recorded}${snapshotSuffix}`,
      lockWaiters,
      lockSampleAt,
      metricFreshness,
    };
  }

  if (lockWaiters === null) {
    return {
      state: "indeterminate",
      message: `Cannot determine current lock blocking: the latest metric sample has no lock_waiters value (null); see the listed limitations.${snapshotSuffix}`,
      lockWaiters,
      lockSampleAt,
      metricFreshness,
    };
  }

  if (lockWaiters > 0) {
    if (
      snapshotCapturedAt === null ||
      lockSampleAt === null ||
      !snapshotMatchesSample(snapshotCapturedAt, lockSampleAt)
    ) {
      const lagSec =
        snapshotCapturedAt === null || lockSampleAt === null
          ? null
          : Math.max(0, Math.round((lockSampleAt - snapshotCapturedAt) / 1000));
      const storedNote =
        snapshotCapturedAt === null
          ? "No blocking snapshot has been stored yet."
          : `The blocking entries below are an older capture from ${lagSec}s before that sample, not this round's blocking chain.`;
      return {
        state: "active_wait_without_details",
        message: `The latest metric sample at ${lockSampleAt ?? "unknown time"} reports ${lockWaiters} lock waiter(s), but no blocking details were captured for that round, so this tool has no current blocking chain. ${storedNote} Do not describe the stored entries as current blocking.`,
        lockWaiters,
        lockSampleAt,
        metricFreshness,
      };
    }
    const ageText = ` (captured ${Math.max(0, Math.round((now - snapshotCapturedAt) / 1000))}s ago)`;
    return {
      state: "active_wait",
      message: `The latest metric sample at ${lockSampleAt ?? "unknown time"} reports ${lockWaiters} lock waiter(s); the blocking entries below are the most recent capture${ageText}, from the same collection round, and represent current blocking.`,
      lockWaiters,
      lockSampleAt,
      metricFreshness,
    };
  }

  if (hasSnapshot) {
    return {
      state: "no_recent_wait",
      message:
        "The latest metric sample reports 0 lock waiters; the blocking entries below are earlier records, not necessarily current blocking. Blocking snapshots are only taken when lock waits are detected.",
      lockWaiters,
      lockSampleAt,
      metricFreshness,
    };
  }

  return {
    state: "no_recent_wait",
    message:
      "No blocking snapshot has been stored yet. The latest metric sample reports 0 lock waiters; blocking snapshots are only taken when lock waits are detected, so no lock waiting likely occurred.",
    lockWaiters,
    lockSampleAt,
    metricFreshness,
  };
}

import type {
  AlertEntry,
  AlertRule,
  AlertSeverity,
  ConnectionEnvironment,
  MetricKey,
  MetricValues,
  ReplicationStatus,
  ServiceFailure,
  TableCapacityEntry,
} from "./contract";

export interface AlertRuleState {
  warningCount: number;
  criticalCount: number;
  recoveryCount: number;
  recentDeadlocks: Array<{ at: number; value: number }>;
}

export interface AlertEngineState {
  alerts: Record<string, AlertEntry>;
  rules: Record<string, AlertRuleState>;
  lastUptimeByConnection: Record<string, number | null>;
}

export function createEmptyAlertState(): AlertEngineState {
  return { alerts: {}, rules: {}, lastUptimeByConnection: {} };
}

export interface AlertEvaluationInput {
  connectionId: string;
  environment: ConnectionEnvironment;
  now: number;
  /** Current collection interval in seconds; thresholds are converted from 5-minute counts. */
  intervalSec: number;
  metrics: MetricValues | null;
  failure: ServiceFailure | null;
  replication: ReplicationStatus | null;
  tables: readonly TableCapacityEntry[] | null;
  medianResponseMs24h: number | null;
  /** Internal collector fields (not MetricKeys). */
  longestLockWaitSec?: number | null;
  longestIdleInTxSec?: number | null;
  cacheAccessesDelta?: number | null;
  tempTablesDelta?: number | null;
  /** Actual cadence of replication checks (15 min when configured, 1 h for the probe). */
  replicationIntervalSec?: number | null;
}

const FIVE_MINUTES_MS = 5 * 60_000;
const FIFTEEN_MINUTES_MS = 15 * 60_000;
const ONE_HOUR_MS = 60 * 60_000;

/** Converts a consecutive-count rule written for 5-minute sampling to the current interval. */
export function requiredCount(baseCount: number, intervalSec: number): number {
  return requiredCountForDuration(baseCount * FIVE_MINUTES_MS, intervalSec);
}

/** Converts a duration requirement to the number of consecutive evaluations at intervalSec. */
export function requiredCountForDuration(durationMs: number, intervalSec: number): number {
  return Math.max(1, Math.ceil(durationMs / (Math.max(1, intervalSec) * 1_000)));
}

function alertKey(connectionId: string, rule: AlertRule): string {
  return `${connectionId}:${rule}`;
}

function emptyRuleState(): AlertRuleState {
  return { warningCount: 0, criticalCount: 0, recoveryCount: 0, recentDeadlocks: [] };
}

function ruleState(state: AlertEngineState, key: string): AlertRuleState {
  state.rules[key] ??= emptyRuleState();
  return state.rules[key]!;
}

function cloneState(state: AlertEngineState): AlertEngineState {
  return JSON.parse(JSON.stringify(state)) as AlertEngineState;
}

interface SetAlertOptions {
  active: boolean;
  severity?: AlertSeverity;
  metric: MetricKey | null;
  value: number | null;
  threshold: number | null;
  now: number;
}

function setAlert(
  state: AlertEngineState,
  connectionId: string,
  rule: AlertRule,
  options: SetAlertOptions,
): void {
  const key = alertKey(connectionId, rule);
  const existing = state.alerts[key];
  if (!options.active) {
    if (existing && existing.state === "firing") {
      existing.state = "resolved";
      existing.updatedAt = options.now;
      existing.resolvedAt = options.now;
    }
    return;
  }
  const severity = options.severity ?? "warning";
  if (existing) {
    if (existing.state === "firing") {
      existing.severity = severity;
      existing.metric = options.metric;
      existing.value = options.value;
      existing.threshold = options.threshold;
      existing.updatedAt = options.now;
      existing.resolvedAt = null;
    } else {
      existing.state = "firing";
      existing.severity = severity;
      existing.metric = options.metric;
      existing.value = options.value;
      existing.threshold = options.threshold;
      existing.triggeredAt = options.now;
      existing.updatedAt = options.now;
      existing.resolvedAt = null;
    }
    return;
  }
  state.alerts[key] = {
    id: key,
    connectionId,
    rule,
    severity,
    state: "firing",
    metric: options.metric,
    value: options.value,
    threshold: options.threshold,
    triggeredAt: options.now,
    updatedAt: options.now,
    resolvedAt: null,
  };
}

interface StepParams {
  connectionId: string;
  rule: AlertRule;
  now: number;
  criticalNow: boolean;
  warningNow: boolean;
  recoveryNow: boolean;
  criticalRequired: number;
  warningRequired: number;
  recoveryRequired: number;
  metric: MetricKey | null;
  value: number | null;
  threshold: number | null;
}

function stepRule(state: AlertEngineState, params: StepParams): void {
  const key = alertKey(params.connectionId, params.rule);
  const rs = ruleState(state, key);
  if (params.criticalNow) {
    rs.criticalCount += 1;
    rs.warningCount = 0;
    rs.recoveryCount = 0;
    if (rs.criticalCount >= params.criticalRequired) {
      setAlert(state, params.connectionId, params.rule, {
        active: true,
        severity: "critical",
        metric: params.metric,
        value: params.value,
        threshold: params.threshold,
        now: params.now,
      });
    }
    return;
  }
  if (params.warningNow) {
    rs.warningCount += 1;
    rs.criticalCount = 0;
    rs.recoveryCount = 0;
    if (rs.warningCount >= params.warningRequired) {
      const existing = state.alerts[key];
      const severity: AlertSeverity =
        existing?.state === "firing" && existing.severity === "critical" ? "critical" : "warning";
      setAlert(state, params.connectionId, params.rule, {
        active: true,
        severity,
        metric: params.metric,
        value: params.value,
        threshold: params.threshold,
        now: params.now,
      });
    }
    return;
  }
  if (params.recoveryNow) {
    rs.recoveryCount += 1;
    rs.warningCount = 0;
    rs.criticalCount = 0;
    if (rs.recoveryCount >= params.recoveryRequired) {
      setAlert(state, params.connectionId, params.rule, {
        active: false,
        metric: params.metric,
        value: params.value,
        threshold: params.threshold,
        now: params.now,
      });
    }
    return;
  }
  rs.warningCount = 0;
  rs.criticalCount = 0;
  rs.recoveryCount = 0;
}

function looksLikeAuthFailure(message: string): boolean {
  return /\b(auth|authentication|password|access denied|permission|login)\b/iu.test(message);
}

function handleFailure(state: AlertEngineState, input: AlertEvaluationInput): void {
  const failure = input.failure;
  if (!failure) return;
  // Only a real connection failure counts as the database being unavailable.
  // dbx-mcp being down or DBX denying access must never be reported as a database outage.
  if (failure.code !== "connection_failed") return;
  const key = alertKey(input.connectionId, "unavailable");
  const rs = ruleState(state, key);
  const threshold = requiredCount(looksLikeAuthFailure(failure.message) ? 2 : 3, input.intervalSec);
  rs.criticalCount += 1;
  rs.warningCount = 0;
  rs.recoveryCount = 0;
  if (rs.criticalCount >= threshold) {
    setAlert(state, input.connectionId, "unavailable", {
      active: true,
      severity: "critical",
      metric: null,
      value: null,
      threshold: null,
      now: input.now,
    });
  }
}

function handleSuccess(state: AlertEngineState, input: AlertEvaluationInput): void {
  const metrics = input.metrics!;
  const connectionId = input.connectionId;
  const intervalSec = input.intervalSec;
  const now = input.now;

  const unavailableKey = alertKey(connectionId, "unavailable");
  const unavailable = state.alerts[unavailableKey];
  if (unavailable && unavailable.state === "firing") {
    setAlert(state, connectionId, "unavailable", {
      active: false,
      metric: null,
      value: null,
      threshold: null,
      now,
    });
  }
  const unavailableRule = state.rules[unavailableKey];
  if (unavailableRule) {
    unavailableRule.warningCount = 0;
    unavailableRule.criticalCount = 0;
    unavailableRule.recoveryCount = 0;
  }

  const previousUptime = state.lastUptimeByConnection[connectionId] ?? null;
  const currentUptime = metrics.uptime_sec;
  if (previousUptime !== null && currentUptime !== null && currentUptime < previousUptime) {
    // Database restarted: reset streaks and never raise a reminder from the restart.
    for (const key of Object.keys(state.rules)) {
      if (key.startsWith(`${connectionId}:`)) {
        state.rules[key] = emptyRuleState();
      }
    }
    state.lastUptimeByConnection[connectionId] = currentUptime;
    return;
  }
  state.lastUptimeByConnection[connectionId] = currentUptime ?? previousUptime;

  const baseParams = {
    connectionId,
    now,
    criticalRequired: requiredCount(2, intervalSec),
    warningRequired: requiredCount(2, intervalSec),
    recoveryRequired: requiredCount(2, intervalSec),
  };

  // slow_response
  const response = metrics.response_ms;
  if (response !== null && Number.isFinite(response)) {
    const median = input.medianResponseMs24h ?? 0;
    const baseline = Math.max(3_000, 3 * median);
    const criticalNow = response > 10_000;
    const warningNow = !criticalNow && response > baseline;
    const recoveryNow = response < Math.max(1_500, 1.5 * median);
    stepRule(state, {
      ...baseParams,
      rule: "slow_response",
      criticalNow,
      warningNow,
      recoveryNow,
      warningRequired: requiredCount(3, intervalSec),
      metric: "response_ms",
      value: response,
      threshold: criticalNow ? 10_000 : baseline,
    });
  }

  // connections_high
  const used = metrics.connections_used;
  const max = metrics.connections_max;
  if (used !== null && max !== null && max > 0) {
    const ratio = used / max;
    const remaining = max - used;
    const immediate = ratio >= 0.95 || remaining <= 2;
    const criticalNow = ratio >= 0.9 || immediate;
    const warningNow = !criticalNow && ratio >= 0.8;
    const recoveryNow = ratio < 0.75;
    stepRule(state, {
      ...baseParams,
      rule: "connections_high",
      criticalNow,
      warningNow,
      recoveryNow,
      criticalRequired: immediate ? requiredCount(1, intervalSec) : baseParams.criticalRequired,
      metric: "connections_used",
      value: used,
      threshold: criticalNow ? max * 0.9 : max * 0.8,
    });
  }

  // idle_in_transaction (longest idle-in-transaction time, not the longest transaction)
  const idleCount = metrics.sessions_idle_in_tx;
  const longestIdleInTx = input.longestIdleInTxSec ?? null;
  if (idleCount !== null && (idleCount === 0 || longestIdleInTx !== null)) {
    const idleSeconds = longestIdleInTx ?? 0;
    const criticalNow = idleCount > 0 && (idleSeconds >= 1_800 || (idleCount >= 5 && idleSeconds >= 60));
    const warningNow = !criticalNow && idleCount > 0 && idleSeconds >= 300;
    const recoveryNow = idleCount === 0 || idleSeconds < 60;
    stepRule(state, {
      ...baseParams,
      rule: "idle_in_transaction",
      criticalNow,
      warningNow,
      recoveryNow,
      metric: "longest_tx_sec",
      value: longestIdleInTx,
      threshold: criticalNow ? 1_800 : 300,
    });
  }

  // long_transaction (longest transaction or query)
  const longestTx = metrics.longest_tx_sec;
  const longestQuery = metrics.longest_query_sec;
  if (longestTx !== null || longestQuery !== null) {
    const value = Math.max(longestTx ?? Number.NEGATIVE_INFINITY, longestQuery ?? Number.NEGATIVE_INFINITY);
    const criticalNow = value >= 1_800;
    const warningNow = !criticalNow && value >= 300;
    const recoveryNow = value < 60;
    stepRule(state, {
      ...baseParams,
      rule: "long_transaction",
      criticalNow,
      warningNow,
      recoveryNow,
      metric: "longest_tx_sec",
      value,
      threshold: criticalNow ? 1_800 : 300,
    });
  }

  // lock_waiting (longest lock wait, never the longest query duration)
  const waiters = metrics.lock_waiters;
  if (waiters !== null) {
    const waitSec = input.longestLockWaitSec ?? null;
    const criticalNow = waiters >= 10 || (waiters > 0 && waitSec !== null && waitSec >= 120);
    const warningNow =
      !criticalNow && (waiters >= 5 || (waiters > 0 && waitSec !== null && waitSec >= 30));
    const recoveryNow = waiters === 0 || (waiters > 0 && waitSec !== null && waitSec < 5);
    stepRule(state, {
      ...baseParams,
      rule: "lock_waiting",
      criticalNow,
      warningNow,
      recoveryNow,
      metric: "lock_waiters",
      value: waiters,
      threshold: criticalNow ? 10 : 5,
    });
  }

  // deadlocks (15-minute rolling sum)
  const deadlocksDelta = metrics.deadlocks_delta;
  if (deadlocksDelta !== null && Number.isFinite(deadlocksDelta)) {
    const key = alertKey(connectionId, "deadlocks");
    const rs = ruleState(state, key);
    rs.recentDeadlocks = (rs.recentDeadlocks ?? []).filter((entry) => entry.at >= now - FIFTEEN_MINUTES_MS);
    if (deadlocksDelta > 0) rs.recentDeadlocks.push({ at: now, value: deadlocksDelta });
    const sum = rs.recentDeadlocks.reduce((total, entry) => total + entry.value, 0);
    const criticalNow = sum >= 10;
    const warningNow = !criticalNow && sum >= 3;
    const recoveryNow = deadlocksDelta === 0 && sum === 0;
    stepRule(state, {
      ...baseParams,
      rule: "deadlocks",
      criticalNow,
      warningNow,
      recoveryNow,
      criticalRequired: 1,
      warningRequired: 1,
      recoveryRequired: requiredCountForDuration(FIFTEEN_MINUTES_MS, intervalSec),
      metric: "deadlocks_delta",
      value: deadlocksDelta,
      threshold: criticalNow ? 10 : 3,
    });
  }

  // cache_hit_low (requires at least 1000 cache accesses in the interval)
  const hitRatio = metrics.cache_hit_ratio;
  const cacheAccesses = input.cacheAccessesDelta ?? null;
  if (hitRatio !== null && Number.isFinite(hitRatio) && cacheAccesses !== null && cacheAccesses >= 1_000) {
    const criticalNow = hitRatio < 0.9;
    const warningNow = !criticalNow && hitRatio < 0.95;
    const recoveryNow = hitRatio >= 0.96;
    stepRule(state, {
      ...baseParams,
      rule: "cache_hit_low",
      criticalNow,
      warningNow,
      recoveryNow,
      warningRequired: requiredCount(3, intervalSec),
      criticalRequired: requiredCount(3, intervalSec),
      metric: "cache_hit_ratio",
      value: hitRatio,
      threshold: criticalNow ? 0.9 : 0.95,
    });
  }

  // temp_disk_high (requires at least 100 temporary tables in the interval)
  const tempRatio = metrics.temp_disk_ratio;
  const tempTables = input.tempTablesDelta ?? null;
  if (tempRatio !== null && Number.isFinite(tempRatio) && tempTables !== null && tempTables >= 100) {
    const warningNow = tempRatio > 0.25;
    const recoveryNow = tempRatio < 0.1;
    stepRule(state, {
      ...baseParams,
      rule: "temp_disk_high",
      criticalNow: false,
      warningNow,
      recoveryNow,
      warningRequired: requiredCount(3, intervalSec),
      metric: "temp_disk_ratio",
      value: tempRatio,
      threshold: 0.25,
    });
  }

  // dead_tuples_high (hourly capacity snapshots; 3h warning / 2h critical)
  if (input.tables && input.tables.length > 0) {
    const rows = input.tables.filter(
      (table) => table.deadTuples !== null && table.deadTupleRatio !== null,
    );
    if (rows.length > 0) {
      const worst = rows.reduce((current, table) =>
        (table.deadTuples ?? -1) > (current.deadTuples ?? -1) ? table : current,
      );
      const deadTuples = worst.deadTuples!;
      const deadRatio = worst.deadTupleRatio!;
      const criticalNow = deadTuples >= 100_000 && deadRatio >= 0.4;
      const warningNow = !criticalNow && deadTuples >= 10_000 && deadRatio >= 0.2;
      const recoveryNow = deadRatio < 0.1 || deadTuples < 5_000;
      stepRule(state, {
        ...baseParams,
        rule: "dead_tuples_high",
        criticalNow,
        warningNow,
        recoveryNow,
        warningRequired: requiredCountForDuration(3 * ONE_HOUR_MS, intervalSec),
        criticalRequired: requiredCountForDuration(2 * ONE_HOUR_MS, intervalSec),
        recoveryRequired: requiredCountForDuration(2 * ONE_HOUR_MS, intervalSec),
        metric: null,
        value: deadTuples,
        threshold: criticalNow ? 100_000 : 10_000,
      });
    }
  }

  // replication_lag (consecutive counts use the replication check cadence)
  const replication = input.replication;
  if (replication && replication.state !== "unknown") {
    const replicationInterval = input.replicationIntervalSec ?? intervalSec;
    const replicationParams = {
      ...baseParams,
      criticalRequired: requiredCount(2, replicationInterval),
      warningRequired: requiredCount(2, replicationInterval),
      recoveryRequired: requiredCount(2, replicationInterval),
      rule: "replication_lag" as const,
      metric: "replication_lag_sec" as const,
    };
    if (replication.state === "not_configured") {
      stepRule(state, {
        ...replicationParams,
        criticalNow: false,
        warningNow: false,
        recoveryNow: true,
        value: null,
        threshold: 30,
      });
    } else if (replication.state === "stopped") {
      stepRule(state, {
        ...replicationParams,
        criticalNow: true,
        warningNow: false,
        recoveryNow: false,
        value: replication.lagSec,
        threshold: 300,
      });
    } else if (replication.lagSec !== null && Number.isFinite(replication.lagSec)) {
      const lag = replication.lagSec;
      const criticalNow = lag > 300;
      const warningNow = !criticalNow && lag > 30;
      const recoveryNow = lag < 10;
      stepRule(state, {
        ...replicationParams,
        criticalNow,
        warningNow,
        recoveryNow,
        value: lag,
        threshold: criticalNow ? 300 : 30,
      });
    }
  }
}

/**
 * Pure alert evaluation. Null metrics never trigger and never recover a rule, and
 * non-production connections never raise alerts.
 */
export function evaluateAlerts(
  state: AlertEngineState,
  input: AlertEvaluationInput,
): AlertEngineState {
  const next = cloneState(state);
  const connectionId = input.connectionId;
  if (input.environment !== "production") {
    for (const alert of Object.values(next.alerts)) {
      if (alert.connectionId === connectionId && alert.state === "firing") {
        alert.state = "resolved";
        alert.updatedAt = input.now;
        alert.resolvedAt = input.now;
      }
    }
    for (const key of Object.keys(next.rules)) {
      if (key.startsWith(`${connectionId}:`)) delete next.rules[key];
    }
    return next;
  }
  if (input.metrics === null) {
    handleFailure(next, input);
    return next;
  }
  handleSuccess(next, input);
  return next;
}

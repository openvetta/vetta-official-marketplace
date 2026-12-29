import type { DbEngine, EngineVersion } from "./metric-types";

/** PostgreSQL reports server_version_num as major * 10000 + minor. */
export function parsePostgresVersionNum(
  versionNum: number | null,
): EngineVersion | null {
  if (versionNum === null || !Number.isFinite(versionNum) || versionNum <= 0) {
    return null;
  }
  const rounded = Math.trunc(versionNum);
  const major = Math.floor(rounded / 10000);
  if (major >= 10) {
    const minor = rounded % 10000;
    return { major, minor, patch: 0, raw: String(rounded) };
  }
  const minor = Math.floor(rounded / 100) % 100;
  const patch = rounded % 100;
  return { major, minor, patch, raw: String(rounded) };
}

/**
 * Parses common MySQL / MariaDB / PostgreSQL version strings.
 * Handles MariaDB's historical "5.5.5-" compatibility prefix.
 */
export function parseVersionText(text: string | null): EngineVersion | null {
  if (!text) {
    return null;
  }
  let candidate = text.trim();
  if (/mariadb/i.test(candidate) && candidate.startsWith("5.5.5-")) {
    candidate = candidate.slice("5.5.5-".length);
  }
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(candidate);
  if (!match) {
    return null;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] === undefined ? 0 : Number(match[3]);
  if (![major, minor, patch].every((part) => Number.isFinite(part))) {
    return null;
  }
  return { major, minor, patch, raw: text };
}

export function detectMySqlEngine(
  versionText: string | null,
  fallback: DbEngine = "mysql",
): DbEngine {
  if (versionText && /mariadb/i.test(versionText)) {
    return "mariadb";
  }
  return fallback === "mariadb" ? "mariadb" : "mysql";
}

export function compareVersions(a: EngineVersion, b: EngineVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function atLeast(
  version: EngineVersion | null,
  major: number,
  minor = 0,
  patch = 0,
): boolean {
  if (!version) {
    return false;
  }
  return compareVersions(version, { major, minor, patch, raw: "" }) >= 0;
}

/**
 * pg_locks.waitstart exists since PostgreSQL 14 (13 has no such column).
 * When the version is still unknown the query must not reference the column,
 * so an unknown version is treated as "not available".
 */
export function supportsPgLockWaitStart(version: EngineVersion | null): boolean {
  return version !== null && version.major >= 14;
}

/** PostgreSQL 13 renamed total_time/mean_time/max_time to *_exec_time. */
export function isPostgresSlowQueryExecTime(
  version: EngineVersion | null,
): boolean {
  return version === null ? true : version.major >= 13;
}

/** MySQL 8.0.22+ and MariaDB 10.5.1+ accept SHOW REPLICA STATUS. */
export function isMysqlReplicaStatusSupported(
  engine: DbEngine,
  version: EngineVersion | null,
): boolean {
  if (engine === "mariadb") {
    return version === null ? true : atLeast(version, 10, 5, 1);
  }
  return version === null ? true : atLeast(version, 8, 0, 22);
}

/** MySQL 8.0.1+ exposes performance_schema.data_lock_waits; MariaDB never does. */
export function isMysqlDataLockWaitsSupported(
  engine: DbEngine,
  version: EngineVersion | null,
): boolean {
  if (engine !== "mysql") {
    return false;
  }
  return version === null ? true : atLeast(version, 8, 0, 1);
}

/** performance_schema.events_errors_summary_global_by_error: MySQL 8.0.12+. */
export function isMysqlErrorSummarySupported(
  engine: DbEngine,
  version: EngineVersion | null,
): boolean {
  if (engine !== "mysql") {
    return false;
  }
  return version === null ? true : atLeast(version, 8, 0, 12);
}

/** MySQL 8.0+ has performance_schema.processlist; 5.7 and MariaDB use I_S. */
export function prefersPerformanceSchemaProcesslist(
  engine: DbEngine,
  version: EngineVersion | null,
): boolean {
  if (engine !== "mysql") {
    return false;
  }
  return version === null ? true : atLeast(version, 8, 0, 0);
}

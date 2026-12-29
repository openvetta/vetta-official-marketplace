import {
  emptyMetricValues,
  type CapabilityLimitationCode,
  type DatabaseCapacityEntry,
  type DbEngine,
  type DbxQueryOptions,
  type DbxQueryResult,
  type MetricValues,
  type ObservatoryErrorCode,
  type SlowQueryEntry as ContractSlowQueryEntry,
  type TableCapacityEntry as ContractTableCapacityEntry,
} from "./contract";
import {
  classifyMetricsQueryError,
  combineMySqlDegradedCore,
  computeRates,
  buildMySqlCapacityQuery,
  buildMySqlCoreQuery,
  buildMySqlLockChainQuery,
  buildMySqlReplicationQuery,
  buildMySqlSessionSnapshotQuery,
  buildMySqlShowStatusQuery,
  buildMySqlSlowQueriesQuery,
  buildPostgresCoreQuery,
  buildPostgresDatabaseCapacityQuery,
  buildPostgresLockChainQuery,
  buildPostgresReplicationQuery,
  buildPostgresSlowQueriesQuery,
  buildPostgresTableCapacityQuery,
  choosePostgresTableDatabase,
  detectMySqlEngine,
  emptyCounterSample,
  needsMySqlShowFallback,
  parseMySqlCapacity,
  parseMySqlCore,
  parseMySqlLockChains,
  parseMySqlReplication,
  parseMySqlSessionSnapshot,
  parseMySqlShowStatus,
  parseMySqlSlowQueries,
  parsePostgresCore,
  parsePostgresDatabaseCapacity,
  parsePostgresLockChains,
  parsePostgresReplication,
  parsePostgresSlowQueries,
  parsePostgresTableCapacity,
  QUERY_TIMEOUT_SECS,
  supportsPgLockWaitStart,
  type CounterSample,
  type DbEngine as MetricsDbEngine,
  type LimitationCode,
  type ParsedCore,
} from "./metrics";
import {
  emptyCollectorCounters,
  type Collector,
  type CollectorBlockingResult,
  type CollectorConnection,
  type CollectorConnectionState,
  type CollectorCoreResult,
  type CollectorCounters,
  type CollectorDatabaseCapacityResult,
  type CollectorReplicationResult,
  type CollectorSlowQueriesResult,
  type CollectorTableCapacityResult,
  type CoreCollectContext,
} from "./collector";

const HOUR_MS = 60 * 60_000;
const POSTGRES_TABLE_ROW_LIMIT = 1_000;

/**
 * Problems a different query shape can work around: a missing privilege, an
 * unreadable performance_schema, or a missing table/column.
 */
const QUERY_SHAPE_ERROR =
  /(permission denied|command denied|\b1142\b|\b1227\b|process privilege|unknown column|unknown table|doesn't exist|does not exist|no such table|no such column|performance_schema|events_statements_summary|global_status)/iu;

/**
 * Problems that mean the database, dbx-mcp or DBX itself is unreachable or
 * refusing us. These must be rethrown as-is: retrying with another query can
 * only add more calls to the DBX MCP history without fixing anything.
 */
const TRANSPORT_ERROR =
  /(access denied for user|authentication failed|connection refused|connection reset|could not connect|failed to connect|no route to host|unknown database|dbx not running|keyring|secret key|data migration)/iu;

export type DbxQueryExecutor = (
  connectionId: string,
  sql: string,
  options?: DbxQueryOptions,
) => Promise<DbxQueryResult>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failureCodeOf(error: unknown): ObservatoryErrorCode | null {
  const candidate = error as {
    code?: unknown;
    toFailure?: () => { code?: unknown };
  } | null;
  if (!candidate) return null;
  if (typeof candidate.code === "string") return candidate.code as ObservatoryErrorCode;
  if (typeof candidate.toFailure === "function") {
    try {
      const code = candidate.toFailure()?.code;
      if (typeof code === "string") return code as ObservatoryErrorCode;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * True only for DB-side query errors that a degradation query can survive.
 * Transport, authorization-policy and dbx-mcp failures return false so the
 * caller rethrows the original error without extra dbx_query calls.
 */
function isDegradableQueryError(error: unknown, extra?: RegExp): boolean {
  const code = failureCodeOf(error);
  if (code !== null && code !== "query_failed") return false;
  const message = messageOf(error);
  if (TRANSPORT_ERROR.test(message)) return false;
  if (extra?.test(message)) return true;
  return QUERY_SHAPE_ERROR.test(message);
}

/** Only a vanishing/unreadable pg_stat_statements justifies retrying without it. */
function isPgStatStatementsQueryError(error: unknown): boolean {
  const code = failureCodeOf(error);
  if (code !== null && code !== "query_failed") return false;
  const message = messageOf(error);
  if (TRANSPORT_ERROR.test(message)) return false;
  return /pg_stat_statements/iu.test(message);
}

function contractCodes(codes: readonly LimitationCode[]): CapabilityLimitationCode[] {
  return [...new Set(codes)] as CapabilityLimitationCode[];
}

function shortServerVersion(
  engine: DbEngine,
  version: { major: number; minor: number; patch: number } | null,
  versionText: string | null,
): string | null {
  if (version) {
    return engine === "postgres"
      ? `${version.major}.${version.minor}`
      : `${version.major}.${version.minor}.${version.patch}`;
  }
  if (versionText) {
    const match = /(\d+)\.(\d+)(?:\.(\d+))?/u.exec(versionText);
    if (match) {
      return engine === "postgres"
        ? `${match[1]}.${match[2]}`
        : `${match[1]}.${match[2]}.${match[3] ?? "0"}`;
    }
  }
  return null;
}

function counterDelta(
  previous: CounterSample | null,
  current: CounterSample,
  a: keyof CounterSample,
  b?: keyof CounterSample,
): number | null {
  if (!previous) return null;
  if (b === undefined) {
    const before = previous[a];
    const after = current[a];
    if (typeof before !== "number" || typeof after !== "number") return null;
    return after >= before ? after - before : null;
  }
  const beforeA = previous[a];
  const beforeB = previous[b];
  const afterA = current[a];
  const afterB = current[b];
  if (
    typeof beforeA !== "number" ||
    typeof beforeB !== "number" ||
    typeof afterA !== "number" ||
    typeof afterB !== "number"
  ) {
    return null;
  }
  const before = beforeA + beforeB;
  const after = afterA + afterB;
  return after >= before ? after - before : null;
}

/**
 * Real collector backed by service/src/metrics/** and the DBX stdio client.
 * All SQL stays behind this adapter; service scheduling and alerts only see the
 * shared Collector interface.
 */
export class MetricsCollector implements Collector {
  private readonly states = new Map<string, CollectorConnectionState>();

  constructor(private readonly query: DbxQueryExecutor) {}

  async collectCore(connection: CollectorConnection, context: CoreCollectContext): Promise<CollectorCoreResult> {
    const previousState = context.previousState ?? this.states.get(connection.id) ?? null;
    if (connection.engine === "postgres") {
      return this.collectPostgresCore(connection, context, previousState);
    }
    return this.collectMySqlCore(connection, context, previousState);
  }

  async collectSlowQueries(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorSlowQueriesResult> {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        if (!state.pgStatStatementsSchema || state.pgStatStatementsUsable !== true) {
          // A missing capability is not a failed query: report it as an
          // explained empty result so the endpoint can show the limitation.
          return {
            ok: true,
            entries: [],
            limitations: [
              state.pgStatStatementsSchema
                ? "pg_stat_statements_not_preloaded"
                : "pg_stat_statements_missing",
            ],
          };
        }
        const result = await this.query(
          connection.id,
          buildPostgresSlowQueriesQuery({ schema: state.pgStatStatementsSchema, version: state.version ?? null }),
          { timeoutSecs: QUERY_TIMEOUT_SECS.slowQueries, maxRows: 100 },
        );
        const parsed = parsePostgresSlowQueries(result);
        return {
          ok: true,
          entries: parsed.entries.map((entry) => this.slowQueryEntry(connection.id, context.now, entry)),
          limitations: contractCodes(parsed.limitations),
          truncated: parsed.truncated,
        };
      }
      const engine = state.engine ?? connection.engine;
      if (state.slowQueriesUsable === false) {
        return { ok: true, entries: [], limitations: ["slow_queries_unavailable"] };
      }
      const result = await this.query(connection.id, buildMySqlSlowQueriesQuery(engine), {
        timeoutSecs: QUERY_TIMEOUT_SECS.slowQueries,
        maxRows: 100,
      });
      const parsed = parseMySqlSlowQueries(result, engine);
      return {
        ok: true,
        entries: parsed.entries.map((entry) => this.slowQueryEntry(connection.id, context.now, entry)),
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated,
      };
    } catch (error) {
      return {
        ok: false,
        entries: [],
        limitations: [this.optionalLimitation(error, "slow_queries_unavailable")],
      };
    }
  }

  async collectDatabaseCapacity(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorDatabaseCapacityResult> {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        const databaseResult = await this.query(
          connection.id,
          buildPostgresDatabaseCapacityQuery(),
          { timeoutSecs: QUERY_TIMEOUT_SECS.capacity, maxRows: 1_000 },
        );
        const databases = parsePostgresDatabaseCapacity(databaseResult);
        const limitations = [...databases.limitations];
        const chosen = choosePostgresTableDatabase({
          configuredDatabase: connection.database,
          databases: databases.databases.map((entry) => ({
            name: entry.name,
            sizeBytes: entry.sizeBytes,
            isTemplate: false,
          })),
        });
        let tables: ContractTableCapacityEntry[] | undefined;
        if (chosen) {
          try {
            const tableResult = await this.query(
              connection.id,
              buildPostgresTableCapacityQuery(),
              { database: chosen, timeoutSecs: QUERY_TIMEOUT_SECS.capacity, maxRows: 1_000 },
            );
            const parsedTables = parsePostgresTableCapacity(tableResult);
            limitations.push(...parsedTables.limitations);
            tables = parsedTables.tables.map((entry) => this.tableEntry(connection.id, context.now, entry, chosen));
          } catch (error) {
            limitations.push(this.optionalLimitation(error, "unknown"));
          }
        }
        return {
          ok: true,
          databases: databases.databases.map((entry) => ({
            connectionId: connection.id,
            database: entry.name,
            sizeBytes: entry.sizeBytes,
            capturedAt: context.now,
          })),
          totalSizeBytes: databases.totalSizeBytes,
          ...(tables !== undefined ? { tables } : {}),
          tablesDatabase: chosen,
          limitations: contractCodes(limitations),
          truncated: databases.truncated,
        };
      }

      const result = await this.query(connection.id, buildMySqlCapacityQuery(), {
        timeoutSecs: QUERY_TIMEOUT_SECS.capacity,
        maxRows: 1_000,
      });
      const parsed = parseMySqlCapacity(result);
      return {
        ok: true,
        databases: parsed.databases.map((entry) => ({
          connectionId: connection.id,
          database: entry.name,
          sizeBytes: entry.sizeBytes,
          capturedAt: context.now,
        })),
        totalSizeBytes: parsed.totalSizeBytes,
        tables: parsed.tables.map((entry) => this.tableEntry(connection.id, context.now, entry, entry.database)),
        tablesDatabase: null,
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated,
      };
    } catch (error) {
      return {
        ok: false,
        databases: [],
        totalSizeBytes: null,
        limitations: [this.optionalLimitation(error, "unknown")],
      };
    }
  }

  async collectTableCapacity(
    connection: CollectorConnection,
    database: string,
    context: { now: number },
  ): Promise<CollectorTableCapacityResult> {
    try {
      if (connection.engine !== "postgres") {
        return { ok: false, tables: [], limitations: ["unsupported_engine"] };
      }
      const result = await this.query(connection.id, buildPostgresTableCapacityQuery(), {
        database,
        timeoutSecs: QUERY_TIMEOUT_SECS.capacity,
        maxRows: POSTGRES_TABLE_ROW_LIMIT,
      });
      const parsed = parsePostgresTableCapacity(result);
      return {
        ok: true,
        tables: parsed.tables.map((entry) => this.tableEntry(connection.id, context.now, entry, database)),
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated,
      };
    } catch (error) {
      return { ok: false, tables: [], limitations: [this.optionalLimitation(error, "unknown")] };
    }
  }

  async collectBlocking(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorBlockingResult> {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        const result = await this.query(
          connection.id,
          buildPostgresLockChainQuery({ lockWaitStart: supportsPgLockWaitStart(state.version ?? null) }),
          {
            timeoutSecs: QUERY_TIMEOUT_SECS.locks,
            maxRows: 100,
          },
        );
        const parsed = parsePostgresLockChains(result);
        return {
          ok: true,
          entries: parsed.entries.map((entry) => ({
            connectionId: connection.id,
            waitingSessionId: entry.waitingPid === null ? null : String(entry.waitingPid),
            blockingSessionIds: entry.blockingPids.map(String),
            waitSec: entry.waitSec,
            blockingTxSec: entry.blockingTxSec,
            database: entry.waitingDatabase,
            table: entry.waitingTable,
            capturedAt: context.now,
          })),
          limitations: contractCodes(parsed.limitations),
          truncated: parsed.truncated,
        };
      }
      const engine = state.engine ?? connection.engine;
      const result = await this.query(connection.id, buildMySqlLockChainQuery(engine, state.version ?? null), {
        timeoutSecs: QUERY_TIMEOUT_SECS.locks,
        maxRows: 100,
      });
      const parsed = parseMySqlLockChains(result);
      return {
        ok: true,
        entries: parsed.entries.map((entry) => ({
          connectionId: connection.id,
          waitingSessionId: entry.waitingThread === null ? null : String(entry.waitingThread),
          blockingSessionIds: entry.blockingThread === null ? [] : [String(entry.blockingThread)],
          waitSec: entry.waitSec,
          blockingTxSec: entry.blockingTxSec,
          database: entry.waitingSchema,
          table: entry.waitingTable,
          capturedAt: context.now,
        })),
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated,
      };
    } catch (error) {
      return {
        ok: false,
        entries: [],
        limitations: [this.optionalLimitation(error, connection.engine === "postgres" ? "unknown" : "session_tx_details_unavailable")],
      };
    }
  }

  async collectReplication(
    connection: CollectorConnection,
    context: { now: number },
  ): Promise<CollectorReplicationResult> {
    const state = this.states.get(connection.id) ?? {};
    try {
      if (connection.engine === "postgres") {
        const isStandby = state.pgIsStandby === true;
        const result = await this.query(connection.id, buildPostgresReplicationQuery(isStandby), {
          timeoutSecs: QUERY_TIMEOUT_SECS.replication,
          maxRows: 100,
        });
        const parsed = parsePostgresReplication(result, isStandby);
        return {
          ok: true,
          state: parsed.state,
          lagSec: parsed.lagSec,
          limitations: contractCodes(parsed.limitations),
          truncated: parsed.truncated,
        };
      }
      const engine = state.engine ?? connection.engine;
      const result = await this.query(connection.id, buildMySqlReplicationQuery(engine, state.version ?? null), {
        timeoutSecs: QUERY_TIMEOUT_SECS.replication,
        maxRows: 100,
      });
      const parsed = parseMySqlReplication(result);
      return {
        ok: true,
        state: parsed.state,
        lagSec: parsed.lagSec,
        limitations: contractCodes(parsed.limitations),
        truncated: parsed.truncated,
      };
    } catch (error) {
      return {
        ok: false,
        state: "unknown",
        lagSec: null,
        limitations: [this.optionalLimitation(error, "replication_status_denied")],
      };
    }
  }

  private async collectPostgresCore(
    connection: CollectorConnection,
    context: CoreCollectContext,
    previousState: CollectorConnectionState | null,
  ): Promise<CollectorCoreResult> {
    const previousSchema =
      previousState?.pgStatStatementsUsable === true ? previousState.pgStatStatementsSchema ?? null : null;
    const lockWaitStart = supportsPgLockWaitStart(previousState?.version ?? null);
    let result: DbxQueryResult;
    try {
      result = await this.query(
        connection.id,
        buildPostgresCoreQuery({
          ...(previousSchema ? { pgStatStatementsSchema: previousSchema } : {}),
          lockWaitStart,
        }),
        { timeoutSecs: QUERY_TIMEOUT_SECS.core, maxRows: 10 },
      );
    } catch (error) {
      // Only a vanished or unreadable extension is retried without it. A database,
      // dbx-mcp or DBX denial problem is rethrown without an extra query.
      if (!previousSchema || !isPgStatStatementsQueryError(error)) throw error;
      result = await this.query(connection.id, buildPostgresCoreQuery({ lockWaitStart }), {
        timeoutSecs: QUERY_TIMEOUT_SECS.core,
        maxRows: 10,
      });
    }
    const parsed = parsePostgresCore(result);
    const version = parsed.capabilities.version;
    const serverVersion = shortServerVersion("postgres", version, parsed.capabilities.versionText);
    const state: CollectorConnectionState = {
      engine: "postgres",
      version,
      serverVersion,
      pgStatStatementsSchema: parsed.capabilities.pgStatStatements?.schema ?? null,
      pgStatStatementsPreloaded: parsed.capabilities.pgStatStatements?.preloaded ?? null,
      pgStatStatementsUsable: parsed.capabilities.pgStatStatements?.usable === true,
      pgIsStandby: parsed.capabilities.isStandby,
      slowQueriesUsable: parsed.capabilities.slowQueriesUsable,
    };
    this.states.set(connection.id, state);
    return this.coreResult(connection, context, parsed, state, serverVersion);
  }

  private async collectMySqlCore(
    connection: CollectorConnection,
    context: CoreCollectContext,
    previousState: CollectorConnectionState | null,
  ): Promise<CollectorCoreResult> {
    let state: CollectorConnectionState = {
      ...previousState,
      engine: previousState?.engine ?? connection.engine,
      version: previousState?.version ?? null,
    };
    const degraded = state.mysqlDegraded === true;
    const retryAt = state.mysqlPrimaryRetryAt ?? null;
    let parsed: ParsedCore;
    const runDegraded = async (primaryError: unknown): Promise<ParsedCore> => {
      const show = parseMySqlShowStatus(
        await this.query(connection.id, buildMySqlShowStatusQuery(), {
          timeoutSecs: QUERY_TIMEOUT_SECS.core,
          maxRows: 1_000,
        }),
      );
      const session = parseMySqlSessionSnapshot(
        await this.query(connection.id, buildMySqlSessionSnapshotQuery(), {
          timeoutSecs: QUERY_TIMEOUT_SECS.core,
          maxRows: 10,
        }),
        state.engine ?? connection.engine,
      );
      const combined = combineMySqlDegradedCore(show, session);
      if (primaryError) {
        const code = classifyMetricsQueryError(messageOf(primaryError));
        combined.limitations.push(code ?? "unknown");
      }
      return combined;
    };

    if (!degraded || retryAt === null || context.now >= retryAt) {
      try {
        const result = await this.query(
          connection.id,
          buildMySqlCoreQuery(state.engine ?? connection.engine, state.version ?? null),
          { timeoutSecs: QUERY_TIMEOUT_SECS.core, maxRows: 10 },
        );
        parsed = parseMySqlCore(result, state.engine ?? connection.engine);
        if (needsMySqlShowFallback(parsed)) {
          parsed = await runDegraded(null);
          state = { ...state, mysqlDegraded: true, mysqlPrimaryRetryAt: context.now + HOUR_MS };
        } else {
          state = { ...state, mysqlDegraded: false, mysqlPrimaryRetryAt: null };
        }
      } catch (error) {
        // Unreachable database, dbx-mcp down or a DBX policy denial: rethrow the
        // original error. Only permission/capability/shape errors degrade, because
        // every extra query costs an entry in the DBX MCP call history.
        if (!isDegradableQueryError(error)) throw error;
        parsed = await runDegraded(error);
        state = { ...state, mysqlDegraded: true, mysqlPrimaryRetryAt: context.now + HOUR_MS };
      }
    } else {
      parsed = await runDegraded(null);
      state = { ...state, mysqlDegraded: true, mysqlPrimaryRetryAt: retryAt };
    }

    const engine = parsed.capabilities.engine;
    const version = parsed.capabilities.version;
    state = {
      ...state,
      engine,
      version,
      serverVersion: shortServerVersion(engine, version, parsed.capabilities.versionText),
      slowQueriesUsable: parsed.capabilities.slowQueriesUsable,
    };
    const limitations = [...parsed.limitations, "tps_explicit_transactions_only" as const];
    this.states.set(connection.id, state);
    return this.coreResult(connection, context, { ...parsed, limitations }, state, state.serverVersion ?? null);
  }

  private coreResult(
    connection: CollectorConnection,
    context: CoreCollectContext,
    parsed: ParsedCore,
    state: CollectorConnectionState,
    serverVersion: string | null,
  ): CollectorCoreResult {
    const previousCounters = context.previousCounters;
    const previousAt = context.previousAt;
    const rates = computeRates(
      previousCounters && previousAt !== null
        ? { at: previousAt, counters: previousCounters as unknown as CounterSample }
        : null,
      { at: context.now, counters: parsed.counters },
    );
    const metrics: MetricValues = {
      ...emptyMetricValues(),
      ...parsed.metrics,
      ...rates.metrics,
    };
    const cacheAccessesDelta =
      rates.status === "ok"
        ? counterDelta(previousCounters as unknown as CounterSample | null, parsed.counters, "cacheHits", "cacheMisses")
        : null;
    const tempTablesDelta =
      rates.status === "ok"
        ? counterDelta(previousCounters as unknown as CounterSample | null, parsed.counters, "tmpTables")
        : null;
    return {
      serverVersion,
      metrics,
      counters: { ...parsed.counters } as CollectorCounters,
      limitations: contractCodes(parsed.limitations),
      state,
      longestLockWaitSec: parsed.longestLockWaitSec,
      longestIdleInTxSec: parsed.longestIdleInTxSec,
      cacheAccessesDelta,
      tempTablesDelta,
      truncated: parsed.truncated,
    };
  }

  private slowQueryEntry(
    connectionId: string,
    now: number,
    entry: ReturnType<typeof parsePostgresSlowQueries>["entries"][number],
  ): ContractSlowQueryEntry {
    return {
      connectionId,
      database: entry.databaseName,
      queryId: entry.digest ?? entry.queryId,
      template: entry.template,
      calls: entry.calls,
      totalMs: entry.totalTimeMs,
      meanMs: entry.meanTimeMs,
      maxMs: entry.maxTimeMs,
      rowsExamined: entry.rowsExamined,
      rowsSent: entry.rowsSent,
      noIndexUsed: entry.noIndexUsed,
      tempDiskTables: entry.tempDiskTables,
      deltaCalls: null,
      deltaTotalMs: null,
      capturedAt: now,
    };
  }

  private tableEntry(
    connectionId: string,
    now: number,
    entry: ReturnType<typeof parsePostgresTableCapacity>["tables"][number],
    database: string | null,
  ): ContractTableCapacityEntry {
    return {
      connectionId,
      database: entry.database ?? database,
      schema: entry.schema,
      table: entry.table,
      totalBytes: entry.totalBytes,
      tableBytes: entry.dataBytes,
      indexBytes: entry.indexBytes,
      freeBytes: entry.freeBytes,
      estimatedRows: entry.estimatedRows,
      deadTuples: entry.deadRows,
      deadTupleRatio: entry.deadRatio,
      capturedAt: now,
    };
  }

  private optionalLimitation(error: unknown, fallback: CapabilityLimitationCode): CapabilityLimitationCode {
    const classified = classifyMetricsQueryError(messageOf(error));
    if (classified) return classified as CapabilityLimitationCode;
    return fallback;
  }
}

export function createMetricsCollector(query: DbxQueryExecutor): Collector {
  return new MetricsCollector(query);
}

// Keep the metrics DbEngine type reachable for adapters that import only this module.
export type { MetricsDbEngine };

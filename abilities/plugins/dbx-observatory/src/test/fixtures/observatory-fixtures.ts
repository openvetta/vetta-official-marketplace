import {
  emptyMetricValues,
  type AlertEntry,
  type AlertsResponse,
  type BlockingEntry,
  type BlockingResponse,
  type CapacityQuery,
  type CapacityResponse,
  type CapabilityLimitation,
  type ConnectionSummary,
  type MetricSample,
  type MetricValues,
  type ObservatorySettings,
  type OverviewResponse,
  type SampleNowRequest,
  type SeriesQuery,
  type SeriesResponse,
  type SettingsResponse,
  type SettingsUpdate,
  type SlowQueriesResponse,
  type TableCapacityEntry,
} from "../../../service/src/contract";
import type { ObservatoryApi } from "../../domain/observatory-client";

export const FIXTURE_NOW = 1_700_000_000_000;
const MINUTE = 60_000;

export const FIXTURE_SCENARIOS = [
  "normal",
  "withAlerts",
  "limited",
  "connectionFailed",
  "dbxMcpMissing",
  "dbxMcpNotStarted",
  "noData",
  "seriesWithGaps",
] as const;

export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sample(connectionId: string, timestamp: number, overrides: Partial<MetricValues>): MetricSample {
  return { timestamp, connectionId, values: { ...emptyMetricValues(), ...overrides } };
}

export const fixtureConnections: ConnectionSummary[] = [
  {
    id: "fixture-pg",
    name: "Fixture Postgres",
    engine: "postgres",
    dbType: "postgres",
    host: "pg.fixture.invalid",
    port: 5432,
    database: "fixture_app",
    groupPath: ["Fixtures"],
    note: "",
    supported: true,
    enabled: true,
    environment: "production",
    status: "connected",
    lastError: null,
    serverVersion: "16.10",
    lastSampleAt: FIXTURE_NOW - MINUTE,
  },
  {
    id: "fixture-mysql",
    name: "Fixture MySQL",
    engine: "mysql",
    dbType: "mysql",
    host: "mysql.fixture.invalid",
    port: 3306,
    database: "fixture_shop",
    groupPath: [],
    note: "dev",
    supported: true,
    enabled: true,
    environment: "development",
    status: "connected",
    lastError: null,
    serverVersion: "8.0.36",
    lastSampleAt: FIXTURE_NOW - MINUTE,
  },
  {
    id: "fixture-redis",
    name: "Fixture Redis",
    engine: null,
    dbType: "redis",
    host: "redis.fixture.invalid",
    port: 6379,
    database: null,
    groupPath: [],
    note: "",
    supported: false,
    enabled: false,
    environment: "development",
    status: "unsupported",
    lastError: null,
    serverVersion: null,
    lastSampleAt: null,
  },
];

const pgSample = sample("fixture-pg", FIXTURE_NOW - MINUTE, {
  response_ms: 18.4,
  uptime_sec: 86_400,
  connections_used: 42,
  connections_max: 100,
  sessions_active: 3,
  sessions_idle: 35,
  sessions_idle_in_tx: 1,
  longest_tx_sec: 12,
  longest_query_sec: 1.2,
  lock_waiters: 0,
  tps: 24.5,
  qps: 310,
  rollback_ratio: 0.01,
  cache_hit_ratio: 0.992,
  deadlocks_delta: 0,
  temp_disk_ratio: 0.02,
  total_size_bytes: 1_500_000_000,
  replication_lag_sec: 0.4,
});

const mysqlSample = sample("fixture-mysql", FIXTURE_NOW - MINUTE, {
  response_ms: 6.1,
  uptime_sec: 43_200,
  connections_used: 12,
  connections_max: 151,
  sessions_active: 2,
  sessions_idle: 9,
  sessions_idle_in_tx: 0,
  longest_tx_sec: 4,
  longest_query_sec: 0.4,
  lock_waiters: 1,
  tps: 11.2,
  qps: 145,
  rollback_ratio: 0.02,
  cache_hit_ratio: 0.985,
  deadlocks_delta: 0,
  temp_disk_ratio: 0.04,
  total_size_bytes: 620_000_000,
  replication_lag_sec: null,
});

/** withAlerts keeps the alert values and the displayed sample consistent. */
const alertPgSample = sample("fixture-pg", FIXTURE_NOW - MINUTE, {
  ...pgSample.values,
  response_ms: 4_200,
  connections_used: 92,
});

const limitedSamples: Record<string, MetricSample | null> = {
  "fixture-pg": sample("fixture-pg", FIXTURE_NOW - MINUTE, {
    ...pgSample.values,
    qps: null,
    sessions_active: null,
    sessions_idle: null,
  }),
  "fixture-mysql": sample("fixture-mysql", FIXTURE_NOW - MINUTE, {
    ...mysqlSample.values,
    qps: null,
    lock_waiters: null,
  }),
  "fixture-redis": null,
};

export const fixtureAlerts: AlertEntry[] = [
  {
    id: "fixture-alert-connections",
    connectionId: "fixture-pg",
    rule: "connections_high",
    severity: "critical",
    state: "firing",
    metric: "connections_used",
    value: 92,
    threshold: 90,
    triggeredAt: FIXTURE_NOW - 15 * MINUTE,
    updatedAt: FIXTURE_NOW - MINUTE,
    resolvedAt: null,
  },
  {
    id: "fixture-alert-slow",
    connectionId: "fixture-pg",
    rule: "slow_response",
    severity: "warning",
    state: "firing",
    metric: "response_ms",
    value: 4_200,
    threshold: 3_000,
    triggeredAt: FIXTURE_NOW - 10 * MINUTE,
    updatedAt: FIXTURE_NOW - MINUTE,
    resolvedAt: null,
  },
];

export const fixtureLimitations: Record<string, CapabilityLimitation[]> = {
  "fixture-pg": [
    {
      code: "pg_stat_statements_missing",
      message: "pg_stat_statements is not installed; slow query summaries are unavailable.",
      affectedMetrics: ["qps"],
    },
    {
      code: "database_size_restricted",
      message: "Some databases were skipped because the account cannot read their size.",
      affectedMetrics: ["total_size_bytes"],
    },
  ],
  "fixture-mysql": [
    {
      code: "performance_schema_disabled",
      message: "performance_schema is disabled; slow query summaries and lock chains are unavailable.",
      affectedMetrics: ["qps"],
    },
    {
      code: "session_tx_details_unavailable",
      message: "Session transaction details are unavailable for this account.",
      affectedMetrics: ["sessions_active", "sessions_idle"],
    },
    {
      code: "tps_explicit_transactions_only",
      message: "TPS only counts explicit commits and rollbacks on MySQL.",
      affectedMetrics: ["tps"],
    },
  ],
};

export const fixtureSettings: ObservatorySettings = {
  sampleIntervalSec: 300,
  retentionDays: 7,
  connections: {
    "fixture-pg": { enabled: true, environment: "production" },
    "fixture-mysql": { enabled: true, environment: "development" },
  },
  dbxMcpPath: null,
};

function estimatedDailyCalls(settings: ObservatorySettings): number {
  const enabled = Object.values(settings.connections).filter((entry) => entry.enabled).length;
  const roundsPerDay = Math.ceil(86_400 / settings.sampleIntervalSec);
  // Fixture estimate: two dbx_query calls per enabled connection per round.
  return enabled * roundsPerDay * 2;
}

function slowQueriesFor(connectionId: string, scenario: FixtureScenario): SlowQueriesResponse {
  if (scenario === "noData" || scenario === "dbxMcpMissing" || scenario === "dbxMcpNotStarted") {
    return { connectionId, capturedAt: null, entries: [], limitations: [] };
  }
  const primaryDatabase = connectionId === "fixture-mysql" ? "fixture_shop" : "fixture_app";
  const response: SlowQueriesResponse = {
    connectionId,
    capturedAt: FIXTURE_NOW - 5 * MINUTE,
    entries: [
      {
        connectionId,
        database: primaryDatabase,
        queryId: "fixture-query-1",
        template: "SELECT id, total FROM orders WHERE customer_id = $1",
        calls: 120,
        totalMs: 4_800,
        meanMs: 40,
        maxMs: 220,
        rowsExamined: 3_600,
        rowsSent: 120,
        noIndexUsed: 0,
        tempDiskTables: 0,
        deltaCalls: 12,
        deltaTotalMs: 380,
        capturedAt: FIXTURE_NOW - 5 * MINUTE,
      },
      {
        connectionId,
        database: connectionId === "fixture-pg" ? "fixture_analytics" : primaryDatabase,
        queryId: "fixture-query-2",
        template: "SELECT * FROM invoices WHERE status = ? ORDER BY created_at DESC",
        calls: 80,
        totalMs: 1_600,
        meanMs: 20,
        maxMs: 90,
        rowsExamined: 2_400,
        rowsSent: 80,
        noIndexUsed: 2,
        tempDiskTables: 1,
        deltaCalls: null,
        deltaTotalMs: null,
        capturedAt: FIXTURE_NOW - 5 * MINUTE,
      },
    ],
    limitations: [],
  };
  if (scenario === "limited") {
    return {
      ...response,
      // Old results from before slow-query collection became unavailable.
      capturedAt: FIXTURE_NOW - 6 * 60 * 60_000,
      limitations: clone(fixtureLimitations[connectionId] ?? []),
    };
  }
  return response;
}

const pgDatabases = [
  { database: "fixture_app", sizeBytes: 1_500_000_000 },
  { database: "fixture_analytics", sizeBytes: 820_000_000 },
  { database: "fixture_archive", sizeBytes: 300_000_000 },
];

function tableEntry(
  connectionId: string,
  database: string,
  schema: string,
  table: string,
  totalBytes: number,
  tableBytes: number,
  indexBytes: number,
  estimatedRows: number,
  deadTuples: number,
  capturedAt: number,
): TableCapacityEntry {
  return {
    connectionId,
    database,
    schema,
    table,
    totalBytes,
    tableBytes,
    indexBytes,
    freeBytes: 0,
    estimatedRows,
    deadTuples,
    deadTupleRatio: estimatedRows > 0 ? deadTuples / estimatedRows : null,
    capturedAt,
  };
}

function pgTablesFor(connectionId: string, database: string, capturedAt: number): TableCapacityEntry[] {
  if (database === "fixture_app") {
    return [
      tableEntry(connectionId, database, "public", "orders", 700_000_000, 500_000_000, 200_000_000, 1_200_000, 4_200, capturedAt),
      tableEntry(connectionId, database, "public", "invoices", 320_000_000, 250_000_000, 70_000_000, 640_000, 1_100, capturedAt),
    ];
  }
  if (database === "fixture_analytics") {
    return [
      tableEntry(connectionId, database, "public", "events", 520_000_000, 400_000_000, 120_000_000, 3_400_000, 2_800, capturedAt),
      tableEntry(connectionId, database, "public", "daily_rollups", 180_000_000, 140_000_000, 40_000_000, 420_000, 160, capturedAt),
    ];
  }
  if (database === "fixture_archive") {
    return [
      tableEntry(connectionId, database, "public", "audit_log", 260_000_000, 210_000_000, 50_000_000, 2_100_000, 9_500, capturedAt),
    ];
  }
  return [];
}

function capacityFor(connectionId: string, database: string | undefined, scenario: FixtureScenario): CapacityResponse {
  if (scenario === "noData" || scenario === "dbxMcpMissing" || scenario === "dbxMcpNotStarted") {
    return {
      connectionId,
      capturedAt: null,
      databases: [],
      totalSizeBytes: null,
      tablesDatabase: null,
      tables: [],
      limitations: [],
    };
  }
  const capturedAt = FIXTURE_NOW - 30 * MINUTE;
  const limitations = scenario === "limited" ? clone(fixtureLimitations[connectionId] ?? []) : [];

  if (connectionId === "fixture-pg") {
    const databases = pgDatabases.map((entry) => ({
      connectionId,
      database: entry.database,
      sizeBytes: entry.sizeBytes,
      capturedAt,
    }));
    return {
      connectionId,
      capturedAt,
      databases,
      totalSizeBytes: pgDatabases.reduce((sum, entry) => sum + entry.sizeBytes, 0),
      tablesDatabase: database ?? null,
      tables: database ? pgTablesFor(connectionId, database, capturedAt) : [],
      limitations,
    };
  }

  if (connectionId === "fixture-mysql") {
    return {
      connectionId,
      capturedAt,
      databases: [{ connectionId, database: "fixture_shop", sizeBytes: 620_000_000, capturedAt }],
      totalSizeBytes: 620_000_000,
      tablesDatabase: null,
      tables: [
        tableEntry(connectionId, "fixture_shop", "fixture_shop", "orders", 360_000_000, 260_000_000, 100_000_000, 900_000, 0, capturedAt),
        tableEntry(connectionId, "fixture_shop", "fixture_shop", "order_items", 210_000_000, 160_000_000, 50_000_000, 2_800_000, 0, capturedAt),
      ],
      limitations,
    };
  }

  return {
    connectionId,
    capturedAt,
    databases: [],
    totalSizeBytes: null,
    tablesDatabase: null,
    tables: [],
    limitations,
  };
}

function blockingEntriesFor(connectionId: string): BlockingEntry[] {
  if (connectionId === "fixture-pg") {
    return [
      {
        connectionId,
        waitingSessionId: "101",
        blockingSessionIds: ["102", "103"],
        waitSec: 14,
        blockingTxSec: 48,
        database: "fixture_app",
        table: "orders",
        capturedAt: FIXTURE_NOW - MINUTE,
      },
      {
        connectionId,
        waitingSessionId: "104",
        blockingSessionIds: ["102"],
        waitSec: 6,
        blockingTxSec: 48,
        database: "fixture_app",
        table: "invoices",
        capturedAt: FIXTURE_NOW - MINUTE,
      },
    ];
  }
  if (connectionId === "fixture-mysql") {
    return [
      {
        connectionId,
        waitingSessionId: "201",
        blockingSessionIds: ["202"],
        waitSec: 8,
        blockingTxSec: 22,
        database: "fixture_shop",
        table: "orders",
        capturedAt: FIXTURE_NOW - MINUTE,
      },
    ];
  }
  return [];
}

function blockingFor(connectionId: string, scenario: FixtureScenario): BlockingResponse {
  if (scenario === "noData" || scenario === "dbxMcpMissing" || scenario === "dbxMcpNotStarted") {
    return { connectionId, capturedAt: null, entries: [], limitations: [] };
  }
  if (scenario === "limited") {
    return {
      connectionId,
      capturedAt: FIXTURE_NOW - MINUTE,
      entries: [],
      limitations: clone(fixtureLimitations[connectionId] ?? []),
    };
  }
  const entries = blockingEntriesFor(connectionId);
  return {
    connectionId,
    capturedAt: entries.length > 0 ? FIXTURE_NOW - MINUTE : null,
    entries,
    limitations: [],
  };
}

function seriesFor(query: SeriesQuery, scenario: FixtureScenario): SeriesResponse {
  const stepSec = query.stepSec ?? 300;
  const stepMs = stepSec * 1_000;
  const base = query.from;
  if (scenario === "noData" || scenario === "dbxMcpMissing" || scenario === "dbxMcpNotStarted") {
    return {
      connectionId: query.connectionId,
      metric: query.metric,
      from: query.from,
      to: query.to,
      stepSec,
      points: [],
      gaps: [{ from: query.from, to: query.to }],
    };
  }
  if (scenario === "seriesWithGaps") {
    const gapFrom = Math.min(base + 3 * stepMs, query.to);
    const gapTo = Math.min(base + 6 * stepMs, query.to);
    return {
      connectionId: query.connectionId,
      metric: query.metric,
      from: query.from,
      to: query.to,
      stepSec,
      points: [
        { timestamp: base, value: 10 },
        { timestamp: base + stepMs, value: 12 },
        { timestamp: base + 2 * stepMs, value: null },
        { timestamp: base + 6 * stepMs, value: 15 },
        { timestamp: base + 7 * stepMs, value: 14 },
      ],
      gaps: gapTo > gapFrom ? [{ from: gapFrom, to: gapTo }] : [],
    };
  }
  return {
    connectionId: query.connectionId,
    metric: query.metric,
    from: query.from,
    to: query.to,
    stepSec,
    points: [
      { timestamp: base, value: 10 },
      { timestamp: base + stepMs, value: 12 },
      { timestamp: base + 2 * stepMs, value: 14 },
    ],
    gaps: [],
  };
}

function overviewFor(scenario: FixtureScenario, settings: ObservatorySettings): OverviewResponse {
  const base: OverviewResponse = {
    generatedAt: FIXTURE_NOW,
    connections: clone(fixtureConnections),
    latestSamples: {
      "fixture-pg": clone(pgSample),
      "fixture-mysql": clone(mysqlSample),
      "fixture-redis": null,
    },
    alerts: [],
    dbxMcp: { state: "ready", path: "/fixture/bin/dbx-mcp", version: "0.0.0", lastError: null },
    sampling: {
      intervalSec: settings.sampleIntervalSec,
      lastRoundAt: FIXTURE_NOW - MINUTE,
      nextRoundAt: FIXTURE_NOW + settings.sampleIntervalSec * 1_000 - MINUTE,
    },
    limitations: {},
    replication: {
      "fixture-pg": { state: "replicating", lagSec: 0.4 },
      "fixture-mysql": { state: "not_configured", lagSec: null },
      "fixture-redis": { state: "unknown", lagSec: null },
    },
  };
  if (scenario === "withAlerts") {
    base.alerts = clone(fixtureAlerts);
    base.latestSamples["fixture-pg"] = clone(alertPgSample);
  } else if (scenario === "limited") {
    base.latestSamples = clone(limitedSamples);
    base.limitations = clone(fixtureLimitations);
  } else if (scenario === "connectionFailed") {
    base.connections = base.connections.map((connection) =>
      connection.id === "fixture-pg"
        ? {
            ...connection,
            status: "error",
            lastError: { code: "connection_failed", message: "The connection could not be reached." },
            lastSampleAt: null,
          }
        : connection,
    );
    base.latestSamples["fixture-pg"] = null;
  } else if (scenario === "dbxMcpMissing") {
    base.connections = [];
    base.latestSamples = {};
    base.dbxMcp = {
      state: "missing",
      path: null,
      version: null,
      lastError: { code: "dbx_mcp_missing", message: "dbx-mcp was not found." },
    };
    base.sampling = { intervalSec: settings.sampleIntervalSec, lastRoundAt: null, nextRoundAt: null };
    base.replication = {};
  } else if (scenario === "dbxMcpNotStarted") {
    // A brand-new data directory: dbx-mcp is found but nothing has called it yet, so the
    // service has never read the DBX connection list and reports `not_started`.
    base.connections = [];
    base.latestSamples = {};
    base.dbxMcp = { state: "not_started", path: "/fixture/bin/dbx-mcp", version: null, lastError: null };
    base.sampling = {
      intervalSec: settings.sampleIntervalSec,
      lastRoundAt: null,
      nextRoundAt: FIXTURE_NOW + settings.sampleIntervalSec * 1_000,
    };
    base.replication = {};
  } else if (scenario === "noData") {
    base.connections = base.connections.map((connection) =>
      connection.supported && connection.enabled
        ? { ...connection, status: "unknown", lastSampleAt: null }
        : connection,
    );
    base.latestSamples = { "fixture-pg": null, "fixture-mysql": null, "fixture-redis": null };
    base.sampling = {
      intervalSec: settings.sampleIntervalSec,
      lastRoundAt: null,
      nextRoundAt: FIXTURE_NOW + settings.sampleIntervalSec * 1_000,
    };
  }
  return base;
}

function mergeSettings(settings: ObservatorySettings, update: SettingsUpdate): ObservatorySettings {
  const connections = { ...settings.connections };
  if (update.connections) {
    for (const [id, patch] of Object.entries(update.connections)) {
      connections[id] = {
        ...(connections[id] ?? { enabled: false, environment: "development" }),
        ...patch,
      };
    }
  }
  return {
    sampleIntervalSec: update.sampleIntervalSec ?? settings.sampleIntervalSec,
    retentionDays: update.retentionDays ?? settings.retentionDays,
    connections,
    dbxMcpPath: update.dbxMcpPath !== undefined ? update.dbxMcpPath : settings.dbxMcpPath,
  };
}

export interface FakeObservatoryApi extends ObservatoryApi {
  readonly scenario: FixtureScenario;
  readonly calls: ReadonlyArray<{ method: keyof ObservatoryApi; args: unknown[] }>;
}

/** In-memory ObservatoryApi for workspace UI and Agent tool tests. */
export function createFakeObservatoryApi(scenario: FixtureScenario = "normal"): FakeObservatoryApi {
  let settings: ObservatorySettings = clone(fixtureSettings);
  const calls: Array<{ method: keyof ObservatoryApi; args: unknown[] }> = [];
  const record = (method: keyof ObservatoryApi, args: unknown[] = []) => {
    calls.push({ method, args });
  };
  const settingsResponse = (): SettingsResponse => ({
    settings: clone(settings),
    estimatedDailyCalls: estimatedDailyCalls(settings),
  });

  const api: ObservatoryApi = {
    async connections(refresh = false) {
      record("connections", [refresh]);
      return clone({
        connections: fixtureConnections,
        fetchedAt: FIXTURE_NOW,
        source: refresh ? "dbx_mcp" : "cache",
        dbxMcp: { state: "ready", path: "/fixture/bin/dbx-mcp", version: "0.0.0", lastError: null },
      });
    },
    async overview() {
      record("overview");
      return clone(overviewFor(scenario, settings));
    },
    async series(query: SeriesQuery) {
      record("series", [query]);
      return clone(seriesFor(query, scenario));
    },
    async slowQueries(connectionId: string) {
      record("slowQueries", [connectionId]);
      return clone(slowQueriesFor(connectionId, scenario));
    },
    async capacity(query: CapacityQuery) {
      record("capacity", [query]);
      return clone(capacityFor(query.connectionId, query.database, scenario));
    },
    async blocking(connectionId: string) {
      record("blocking", [connectionId]);
      return clone(blockingFor(connectionId, scenario));
    },
    async alerts(): Promise<AlertsResponse> {
      record("alerts");
      return clone({ generatedAt: FIXTURE_NOW, alerts: scenario === "withAlerts" ? fixtureAlerts : [] });
    },
    async getSettings() {
      record("getSettings");
      return settingsResponse();
    },
    async updateSettings(update: SettingsUpdate) {
      record("updateSettings", [update]);
      settings = mergeSettings(settings, update);
      return settingsResponse();
    },
    async sampleNow(request: SampleNowRequest = {}) {
      record("sampleNow", [request]);
      return clone(overviewFor(scenario, settings));
    },
  };
  return Object.assign(api, { scenario, calls });
}

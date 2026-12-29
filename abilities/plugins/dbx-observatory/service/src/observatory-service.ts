import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  MAX_SAMPLE_INTERVAL_SEC,
  PLUGIN_ID,
  connectionSettings,
  emptyMetricValues,
  normalizeEngine,
  type AlertsResponse,
  type BlockingResponse,
  type CapacityQuery,
  type CapacityResponse,
  type CapabilityLimitation,
  type CapabilityLimitationCode,
  type ConnectionSummary,
  type ConnectionsResponse,
  type DbxConnectionRecord,
  type DbxMcpStatus,
  type DbxQueryOptions,
  type DbxQueryResult,
  type HealthResponse,
  type MetricSample,
  type MetricValues,
  type OverviewResponse,
  type ReplicationStatus,
  type SampleNowRequest,
  type SeriesQuery,
  type SeriesResponse,
  type ServiceFailure,
  type SettingsResponse,
  type SettingsUpdate,
  type SlowQueriesResponse,
  type TableCapacityEntry,
} from "./contract";
import { DbxMcpClient, sanitizeErrorMessage } from "./dbx-mcp-client";
import { evaluateAlerts, createEmptyAlertState, type AlertEngineState } from "./alerts";
import {
  applySlowQueryDeltas,
  emptyCollectorCounters,
  normalizeCoreMetrics,
  type Collector,
  type CollectorConnection,
  type CollectorConnectionState,
  type CollectorCounters,
} from "./collector";
import { estimateDailyCalls, type EstimateConnectionContext } from "./estimated-calls";
import { HistoryStore } from "./history-store";
import { classifyMetricsQueryError } from "./metrics";
import { mergeLimitationCodes, toCapabilityLimitations } from "./limitations";
import { Sampler, type SamplerOptions } from "./sampler";
import { ServiceFailureError } from "./service-error";
import { SettingsStore, sanitizeSettings, validateSettingsUpdate } from "./settings-store";
import { buildSeriesResponse, medianResponseMs } from "./trend";

const SLOW_QUERY_INTERVAL_MS = 15 * 60_000;
const CAPACITY_INTERVAL_MS = 60 * 60_000;
const REPLICATION_INTERVAL_MS = 60 * 60_000;
const REPLICATION_ACTIVE_INTERVAL_MS = 15 * 60_000;
const OPTIONAL_RETRY_MS = 60 * 60_000;
const TABLE_CACHE_TTL_MS = 60 * 60_000;
const DAY_MS = 86_400_000;

export interface ConnectionsClient {
  listConnections(): Promise<DbxConnectionRecord[]>;
  probe(): Promise<DbxMcpStatus>;
  getStatus(): DbxMcpStatus;
  close(): Promise<void>;
}

export interface ObservatoryBackend {
  health(): HealthResponse;
  connections(options: { refresh: boolean }): Promise<ConnectionsResponse>;
  overview(): OverviewResponse;
  series(query: SeriesQuery): Promise<SeriesResponse>;
  slowQueries(connectionId: string): Promise<SlowQueriesResponse>;
  capacity(query: CapacityQuery): Promise<CapacityResponse>;
  blocking(connectionId: string): Promise<BlockingResponse>;
  alerts(): AlertsResponse;
  settings(): SettingsResponse;
  updateSettings(update: SettingsUpdate): Promise<SettingsResponse>;
  sampleNow(request: SampleNowRequest): Promise<OverviewResponse>;
  close(): Promise<void>;
}

export interface ObservatoryServiceOptions {
  dataDir: string;
  version: string;
  collector: Collector;
  createClient?: (customPath: string | null) => ConnectionsClient;
  clock?: () => number;
  samplerOptions?: Partial<Pick<SamplerOptions, "maxConcurrent" | "startupStaggerMs" | "maxFailureBackoffMs">>;
}

type LimitationSource = "core" | "slow" | "capacity" | "tables" | "blocking" | "replication";
type LimitationSources = Partial<Record<LimitationSource, CapabilityLimitationCode[]>>;

interface CoreSnapshot {
  timestamp: number;
  values: MetricValues;
  counters: CollectorCounters;
  serverVersion: string | null;
  limitations: CapabilityLimitationCode[];
  collectorState?: CollectorConnectionState | null;
}

type OptionalQuerySource = "slow" | "capacity" | "blocking" | "replication";

interface CadenceState {
  lastSlowQueriesAt: number | null;
  lastCapacityAt: number | null;
  lastReplicationProbeAt: number | null;
  retryAfter?: Partial<Record<OptionalQuerySource, number>>;
  replicationConfigured?: boolean;
}

interface TableCacheValue {
  tables: TableCapacityEntry[];
  tablesDatabase: string;
  limitations: CapabilityLimitation[];
}

interface RuntimeState {
  lastError: ServiceFailure | null;
  serverVersion: string | null;
  lastSampleAt: number | null;
}

interface ConnectionsCacheFile {
  fetchedAt: number;
  connections: Array<Omit<DbxConnectionRecord, "note">>;
}

interface StoredLimitations {
  sources: LimitationSources;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function defaultCadence(): CadenceState {
  return {
    lastSlowQueriesAt: null,
    lastCapacityAt: null,
    lastReplicationProbeAt: null,
    retryAfter: {},
    replicationConfigured: false,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function optionalFailureCode(error: unknown, fallback: CapabilityLimitationCode): CapabilityLimitationCode {
  return (classifyMetricsQueryError(messageOf(error)) as CapabilityLimitationCode | null) ?? fallback;
}

function emptyCapacity(connectionId: string): CapacityResponse {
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

function emptySlowQueries(connectionId: string): SlowQueriesResponse {
  return { connectionId, capturedAt: null, entries: [], limitations: [] };
}

function emptyBlocking(connectionId: string): BlockingResponse {
  return { connectionId, capturedAt: null, entries: [], limitations: [] };
}

function toFailure(error: unknown): ServiceFailure {
  const candidate = error as {
    code?: unknown;
    toFailure?: () => ServiceFailure;
    message?: unknown;
  };
  if (candidate && typeof candidate.toFailure === "function") {
    try {
      const failure = candidate.toFailure();
      if (failure && typeof failure.code === "string") return failure;
    } catch {
      // Fall through to the generic mapping below.
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return { code: "unknown", message: sanitizeErrorMessage(message) };
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(value)}\n`, "utf8");
    renameSync(tempPath, path);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // Temp file may not exist.
    }
    throw error;
  }
}

export class ObservatoryService implements ObservatoryBackend {
  private readonly dataDir: string;
  private readonly version: string;
  private readonly clock: () => number;
  private readonly collector: Collector;
  private readonly createClient: (customPath: string | null) => ConnectionsClient;
  private readonly settingsStore: SettingsStore;
  private readonly historyStore: HistoryStore;
  private readonly sampler: Sampler;
  private client: ConnectionsClient;

  private readonly connectionRecords = new Map<string, DbxConnectionRecord>();
  private connectionsFetchedAt: number | null = null;
  private readonly runtime = new Map<string, RuntimeState>();
  private readonly latestSamples = new Map<string, MetricSample>();
  private readonly limitationSources = new Map<string, LimitationSources>();
  private readonly replication = new Map<string, ReplicationStatus>();
  private alertState: AlertEngineState = createEmptyAlertState();
  private started = false;
  private pendingLastRoundAt: number | null = null;

  constructor(options: ObservatoryServiceOptions) {
    this.dataDir = options.dataDir;
    this.version = options.version;
    this.clock = options.clock ?? Date.now;
    this.collector = options.collector;
    this.createClient =
      options.createClient ??
      ((customPath) => new DbxMcpClient({ customPath }) as unknown as ConnectionsClient);
    this.settingsStore = new SettingsStore(this.dataDir);
    this.historyStore = new HistoryStore(this.dataDir);
    this.client = this.createClient(this.settingsStore.get().dbxMcpPath);
    this.loadConnectionsCache();
    this.loadPersistedState();
    this.sampler = new Sampler({
      clock: this.clock,
      maxConcurrent: options.samplerOptions?.maxConcurrent ?? 2,
      startupStaggerMs: options.samplerOptions?.startupStaggerMs ?? 2_000,
      maxFailureBackoffMs: options.samplerOptions?.maxFailureBackoffMs ?? 30 * 60_000,
      getIntervalSec: () => this.settingsStore.get().sampleIntervalSec,
      onCollect: (connectionId) => this.collectConnection(connectionId),
    });
    this.sampler.noteRoundAt(this.pendingLastRoundAt);
    this.syncSchedulerConnections();
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.historyStore.cleanup(this.settingsStore.get().retentionDays, this.clock());
    void this.client.probe().catch(() => undefined);
    const settings = this.settingsStore.get();
    const enabledIds = Object.entries(settings.connections)
      .filter(([, value]) => value.enabled)
      .map(([id]) => id);
    if (enabledIds.some((id) => !this.connectionRecords.has(id))) {
      try {
        await this.refreshConnections();
      } catch {
        // Keep running with whatever cache we have; the error is visible through dbxMcp status.
      }
    }
    this.syncSchedulerConnections();
    this.sampler.start();
  }

  async close(): Promise<void> {
    this.sampler.stop();
    await this.client.close();
  }

  async queryDatabase(
    connectionId: string,
    sql: string,
    options?: DbxQueryOptions,
  ): Promise<DbxQueryResult> {
    const client = this.client as ConnectionsClient & {
      query?: (id: string, statement: string, queryOptions?: DbxQueryOptions) => Promise<DbxQueryResult>;
    };
    if (typeof client.query !== "function") {
      throw new ServiceFailureError("dbx_mcp_failed", "The dbx-mcp client does not support queries.");
    }
    return client.query(connectionId, sql, options);
  }

  health(): HealthResponse {
    return {
      ok: true,
      service: PLUGIN_ID,
      version: this.version,
      dbxMcp: this.client.getStatus(),
    };
  }

  async connections({ refresh }: { refresh: boolean }): Promise<ConnectionsResponse> {
    if (!refresh && this.connectionsFetchedAt !== null) {
      return {
        connections: this.summaries(),
        fetchedAt: this.connectionsFetchedAt,
        source: "cache",
        dbxMcp: this.client.getStatus(),
      };
    }
    return this.refreshConnections();
  }

  overview(): OverviewResponse {
    const settings = this.settingsStore.get();
    const sampling = this.sampler.status();
    const limitations: Record<string, CapabilityLimitation[]> = {};
    for (const id of this.connectionRecords.keys()) {
      limitations[id] = this.limitationsFor(id);
    }
    const latestSamples: Record<string, MetricSample | null> = {};
    const replication: Record<string, ReplicationStatus> = {};
    for (const id of this.connectionRecords.keys()) {
      latestSamples[id] = this.effectiveLatestSample(id);
      replication[id] = this.replication.get(id) ?? { state: "unknown", lagSec: null };
    }
    return {
      generatedAt: this.clock(),
      connections: this.summaries(),
      latestSamples,
      alerts: Object.values(this.alertState.alerts)
        .filter((alert) => alert.state === "firing")
        .sort((left, right) => right.updatedAt - left.updatedAt),
      dbxMcp: this.client.getStatus(),
      sampling: {
        intervalSec: settings.sampleIntervalSec,
        lastRoundAt: sampling.lastRoundAt,
        nextRoundAt: sampling.nextRoundAt,
      },
      limitations,
      replication,
    };
  }

  async series(query: SeriesQuery): Promise<SeriesResponse> {
    this.requireConnection(query.connectionId);
    const from = query.from - MAX_SAMPLE_INTERVAL_SEC * 1_000;
    const samples = this.historyStore.readSamples(query.connectionId, from, query.to);
    return buildSeriesResponse(query, samples);
  }

  async slowQueries(connectionId: string): Promise<SlowQueriesResponse> {
    this.requireConnection(connectionId);
    return (
      this.historyStore.readLatest<SlowQueriesResponse>(`slow-queries:${connectionId}`)?.value ??
      emptySlowQueries(connectionId)
    );
  }

  async capacity(query: CapacityQuery): Promise<CapacityResponse> {
    const record = this.requireConnection(query.connectionId);
    const latest = this.historyStore.readLatest<CapacityResponse>(`capacity:${query.connectionId}`)?.value ?? null;
    const base = latest ?? emptyCapacity(query.connectionId);
    if (query.database === undefined) return base;

    const targetDatabase = query.database;
    const knownDatabases = this.knownDatabases(record, base);
    if (!knownDatabases.has(targetDatabase)) {
      throw new ServiceFailureError("invalid_request", `Unknown database for this connection: ${targetDatabase}`);
    }

    const engine = normalizeEngine(record.dbType);
    if (engine !== "postgres") {
      // MySQL/MariaDB capacity tables are already instance-wide in the snapshot.
      return base;
    }

    const now = this.clock();
    const cacheKey = `tables:${query.connectionId}:${targetDatabase}`;
    const cached = this.historyStore.readLatest<TableCacheValue>(cacheKey);
    let tables: TableCapacityEntry[];
    let tableLimitations: CapabilityLimitation[];
    let tableCodes: CapabilityLimitationCode[];

    if (cached && now - cached.savedAt <= TABLE_CACHE_TTL_MS) {
      tables = cached.value.tables;
      tableLimitations = cached.value.limitations;
      tableCodes = tableLimitations.map((item) => item.code);
    } else {
      const connection = this.collectorConnection(record);
      const result = await this.collector.collectTableCapacity(connection, targetDatabase, { now });
      tableCodes = result.limitations ?? [];
      tableLimitations = toCapabilityLimitations(tableCodes);
      tables = (result.tables ?? []).map((table) => ({
        ...table,
        connectionId: table.connectionId || query.connectionId,
        database: table.database ?? targetDatabase,
        capturedAt: table.capturedAt || now,
      }));
      this.historyStore.writeLatest<TableCacheValue>(
        cacheKey,
        { tables, tablesDatabase: targetDatabase, limitations: tableLimitations },
        now,
      );
      this.updateLimitationSource(query.connectionId, "tables", tableCodes, now);
    }

    const mergedLimitations = mergeCapabilityLimitations(base.limitations, tableLimitations);
    const updated: CapacityResponse = {
      ...base,
      connectionId: query.connectionId,
      capturedAt: base.capturedAt ?? now,
      tablesDatabase: targetDatabase,
      tables,
      limitations: mergedLimitations,
    };
    this.historyStore.writeLatest<CapacityResponse>(`capacity:${query.connectionId}`, updated, now);
    return updated;
  }

  async blocking(connectionId: string): Promise<BlockingResponse> {
    this.requireConnection(connectionId);
    return (
      this.historyStore.readLatest<BlockingResponse>(`blocking:${connectionId}`)?.value ??
      emptyBlocking(connectionId)
    );
  }

  alerts(): AlertsResponse {
    return {
      generatedAt: this.clock(),
      alerts: Object.values(this.alertState.alerts).sort((left, right) => right.updatedAt - left.updatedAt),
    };
  }

  settings(): SettingsResponse {
    const settings = this.settingsStore.get();
    return { settings, estimatedDailyCalls: estimateDailyCalls(settings, this.estimateContext()) };
  }

  async updateSettings(update: SettingsUpdate): Promise<SettingsResponse> {
    const known = new Map<string, { supported: boolean }>();
    for (const record of this.connectionRecords.values()) {
      known.set(record.id, { supported: normalizeEngine(record.dbType) !== null });
    }
    const validated = validateSettingsUpdate(update, known);
    const before = this.settingsStore.get();
    const next = this.settingsStore.update(validated);
    if (before.dbxMcpPath !== next.dbxMcpPath) {
      await this.rebuildClient(next.dbxMcpPath);
    }
    if (before.retentionDays !== next.retentionDays) {
      this.historyStore.cleanup(next.retentionDays, this.clock());
    }
    this.syncSchedulerConnections();
    this.sampler.onSettingsChanged();
    return this.settings();
  }

  async sampleNow(request: SampleNowRequest): Promise<OverviewResponse> {
    if (request.connectionId !== undefined) {
      const record = this.requireConnection(request.connectionId);
      if (normalizeEngine(record.dbType) === null) {
        throw new ServiceFailureError("unsupported_engine", "This connection type is not supported.");
      }
      const connSettings = connectionSettings(this.settingsStore.get(), request.connectionId);
      if (!connSettings.enabled) {
        throw new ServiceFailureError("invalid_request", "This connection is disabled.");
      }
      this.syncSchedulerConnections();
      await this.sampler.collectNow(request.connectionId);
    } else {
      this.syncSchedulerConnections();
      await this.sampler.collectNow();
    }
    return this.overview();
  }

  private effectiveLatestSample(connectionId: string): MetricSample | null {
    const sample = this.latestSamples.get(connectionId);
    if (!sample) return null;
    const values = { ...sample.values };
    const capacity = this.historyStore.readLatest<CapacityResponse>(`capacity:${connectionId}`)?.value;
    if (capacity?.totalSizeBytes !== null && capacity?.totalSizeBytes !== undefined) {
      values.total_size_bytes = capacity.totalSizeBytes;
    }
    const replication = this.replication.get(connectionId);
    if (replication?.lagSec !== null && replication?.lagSec !== undefined) {
      values.replication_lag_sec = replication.lagSec;
    }
    return { ...sample, values };
  }

  private estimateContext(): { connections: Record<string, EstimateConnectionContext> } {
    const connections: Record<string, EstimateConnectionContext> = {};
    for (const [id, record] of this.connectionRecords) {
      const core = this.historyStore.readLatest<CoreSnapshot>(`core:${id}`)?.value;
      const replication = this.replication.get(id);
      connections[id] = {
        engine: normalizeEngine(record.dbType),
        slowQueriesAvailable: core?.collectorState?.slowQueriesUsable ?? true,
        replicationConfigured: replication !== undefined && replication.state !== "not_configured",
      };
    }
    return { connections };
  }

  private requireConnection(connectionId: string): DbxConnectionRecord {
    const record = this.connectionRecords.get(connectionId);
    if (!record) throw new ServiceFailureError("not_found", "Unknown connection.");
    return record;
  }

  private collectorConnection(record: DbxConnectionRecord): CollectorConnection {
    const engine = normalizeEngine(record.dbType);
    if (!engine) throw new ServiceFailureError("unsupported_engine", "This connection type is not supported.");
    return { id: record.id, engine, dbType: record.dbType, database: record.database };
  }

  private summaries(): ConnectionSummary[] {
    const settings = this.settingsStore.get();
    return [...this.connectionRecords.values()].map((record) => {
      const engine = normalizeEngine(record.dbType);
      const supported = engine !== null;
      const connSettings = connectionSettings(settings, record.id);
      const enabled = supported && connSettings.enabled;
      const runtime = this.runtimeState(record.id);
      let status: ConnectionSummary["status"] = "unknown";
      if (!supported) status = "unsupported";
      else if (!enabled) status = "disabled";
      else if (runtime.lastError) status = "error";
      else if (runtime.lastSampleAt !== null) status = "connected";
      return {
        id: record.id,
        name: record.name,
        engine,
        dbType: record.dbType,
        host: record.host,
        port: record.port,
        database: record.database,
        groupPath: record.groupPath,
        note: record.note,
        supported,
        enabled,
        environment: connSettings.environment,
        status,
        lastError: runtime.lastError,
        serverVersion: runtime.serverVersion,
        lastSampleAt: runtime.lastSampleAt,
      };
    });
  }

  private runtimeState(connectionId: string): RuntimeState {
    let state = this.runtime.get(connectionId);
    if (!state) {
      state = { lastError: null, serverVersion: null, lastSampleAt: null };
      this.runtime.set(connectionId, state);
    }
    return state;
  }

  private async refreshConnections(): Promise<ConnectionsResponse> {
    const records = await this.client.listConnections();
    this.connectionRecords.clear();
    for (const record of records) this.connectionRecords.set(record.id, record);
    this.connectionsFetchedAt = this.clock();
    this.persistConnectionsCache();
    this.syncSchedulerConnections();
    return {
      connections: this.summaries(),
      fetchedAt: this.connectionsFetchedAt,
      source: "dbx_mcp",
      dbxMcp: this.client.getStatus(),
    };
  }

  private persistConnectionsCache(): void {
    const cache: ConnectionsCacheFile = {
      fetchedAt: this.connectionsFetchedAt ?? this.clock(),
      connections: [...this.connectionRecords.values()].map(({ note: _note, ...rest }) => rest),
    };
    writeJsonAtomic(join(this.dataDir, "connections.json"), cache);
  }

  private loadConnectionsCache(): void {
    const path = join(this.dataDir, "connections.json");
    if (!existsSync(path)) return;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ConnectionsCacheFile>;
      if (typeof parsed.fetchedAt !== "number" || !Array.isArray(parsed.connections)) return;
      for (const item of parsed.connections) {
        if (!item || typeof item.id !== "string" || typeof item.name !== "string") continue;
        this.connectionRecords.set(item.id, {
          id: item.id,
          name: item.name,
          dbType: typeof item.dbType === "string" ? item.dbType : "",
          host: typeof item.host === "string" ? item.host : null,
          port: typeof item.port === "number" ? item.port : null,
          database: typeof item.database === "string" ? item.database : null,
          groupPath: Array.isArray(item.groupPath)
            ? item.groupPath.filter((part): part is string => typeof part === "string")
            : [],
          note: null,
        });
      }
      this.connectionsFetchedAt = parsed.fetchedAt;
    } catch {
      // Ignore a damaged cache; a refresh will rebuild it.
    }
  }

  private loadPersistedState(): void {
    for (const id of this.connectionRecords.keys()) {
      const core = this.historyStore.readLatest<CoreSnapshot>(`core:${id}`)?.value;
      if (core) {
        const values = { ...emptyMetricValues(), ...core.values };
        this.latestSamples.set(id, { timestamp: core.timestamp, connectionId: id, values });
        const runtime = this.runtimeState(id);
        runtime.lastSampleAt = core.timestamp;
        runtime.serverVersion = core.serverVersion;
      }
      const storedLimitations = this.historyStore.readLatest<StoredLimitations>(`limitations:${id}`)?.value;
      if (storedLimitations?.sources) this.limitationSources.set(id, clone(storedLimitations.sources));
      const replication = this.historyStore.readLatest<ReplicationStatus>(`replication:${id}`)?.value;
      if (replication) this.replication.set(id, replication);
    }
    const alertState = this.historyStore.readLatest<AlertEngineState>("alert-state")?.value;
    if (
      alertState &&
      typeof alertState === "object" &&
      alertState.alerts &&
      alertState.rules &&
      alertState.lastUptimeByConnection
    ) {
      this.alertState = alertState;
    }
    let latestRound: number | null = null;
    for (const sample of this.latestSamples.values()) {
      if (latestRound === null || sample.timestamp > latestRound) latestRound = sample.timestamp;
    }
    this.pendingLastRoundAt = latestRound;
  }

  private syncSchedulerConnections(): void {
    const settings = this.settingsStore.get();
    const ids: string[] = [];
    for (const record of this.connectionRecords.values()) {
      const connSettings = connectionSettings(settings, record.id);
      if (normEngine(record.dbType) && connSettings.enabled) ids.push(record.id);
    }
    this.sampler.setConnections(ids);
  }

  private knownDatabases(record: DbxConnectionRecord, base: CapacityResponse): Set<string> {
    const names = new Set<string>();
    for (const database of base.databases) names.add(database.database);
    if (record.database) names.add(record.database);
    return names;
  }

  private limitationsFor(connectionId: string): CapabilityLimitation[] {
    const sources = this.limitationSources.get(connectionId);
    if (!sources) return [];
    const codes = mergeLimitationCodes(...Object.values(sources));
    return toCapabilityLimitations(codes);
  }

  private updateLimitationSource(
    connectionId: string,
    source: LimitationSource,
    codes: CapabilityLimitationCode[],
    now: number,
  ): void {
    const sources = this.limitationSources.get(connectionId) ?? {};
    sources[source] = [...codes];
    this.limitationSources.set(connectionId, sources);
    this.historyStore.writeLatest<StoredLimitations>(`limitations:${connectionId}`, { sources }, now);
  }

  private saveAlertState(now: number): void {
    this.historyStore.writeLatest<AlertEngineState>("alert-state", this.alertState, now);
  }

  private async rebuildClient(customPath: string | null): Promise<void> {
    const oldClient = this.client;
    this.client = this.createClient(customPath);
    await oldClient.close().catch(() => undefined);
    void this.client.probe().catch(() => undefined);
  }

  private async collectConnection(connectionId: string): Promise<boolean> {
    const record = this.connectionRecords.get(connectionId);
    if (!record) return false;
    const settings = this.settingsStore.get();
    const connSettings = connectionSettings(settings, connectionId);
    const engine = normalizeEngine(record.dbType);
    if (!engine || !connSettings.enabled) return true;

    const now = this.clock();
    const intervalSec = settings.sampleIntervalSec;
    const connection = this.collectorConnection(record);
    const previousCore = this.historyStore.readLatest<CoreSnapshot>(`core:${connectionId}`)?.value ?? null;

    try {
      const core = await this.collector.collectCore(connection, {
        now,
        intervalSec,
        previousCounters: previousCore?.counters ?? null,
        previousAt: previousCore?.timestamp ?? null,
        previousState: previousCore?.collectorState ?? null,
      });
      const values = normalizeCoreMetrics(core.metrics);
      const counters = core.counters ?? emptyCollectorCounters();
      const coreLimitations = core.limitations ?? [];
      this.historyStore.appendSample(connectionId, { timestamp: now, intervalSec, scope: "core", values });
      this.historyStore.cleanup(settings.retentionDays, now);
      this.historyStore.writeLatest<CoreSnapshot>(
        `core:${connectionId}`,
        {
          timestamp: now,
          values,
          counters,
          serverVersion: core.serverVersion,
          limitations: coreLimitations,
          collectorState: core.state ?? previousCore?.collectorState ?? null,
        },
        now,
      );
      this.latestSamples.set(connectionId, { timestamp: now, connectionId, values });
      const runtime = this.runtimeState(connectionId);
      runtime.lastSampleAt = now;
      runtime.lastError = null;
      if (core.serverVersion) runtime.serverVersion = core.serverVersion;
      this.updateLimitationSource(connectionId, "core", coreLimitations, now);

      const cadence = this.readCadence(connectionId);
      const retryAfter = (source: OptionalQuerySource): number => cadence.retryAfter?.[source] ?? 0;

      if (
        (cadence.lastSlowQueriesAt === null || now - cadence.lastSlowQueriesAt >= SLOW_QUERY_INTERVAL_MS) &&
        retryAfter("slow") <= now
      ) {
        try {
          const result = await this.collector.collectSlowQueries(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(
              connectionId,
              "slow",
              result.limitations ?? ["slow_queries_unavailable"],
              cadence,
              now,
            );
          } else {
            const previous = this.historyStore.readLatest<SlowQueriesResponse>(`slow-queries:${connectionId}`)?.value;
            const entries = applySlowQueryDeltas(previous?.entries ?? null, result.entries ?? [], now, connectionId);
            const response: SlowQueriesResponse = {
              connectionId,
              capturedAt: now,
              entries,
              limitations: toCapabilityLimitations(result.limitations ?? []),
            };
            this.historyStore.writeLatest(`slow-queries:${connectionId}`, response, now);
            this.updateLimitationSource(connectionId, "slow", result.limitations ?? [], now);
            this.clearOptionalFailure(cadence, "slow");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "slow",
            [optionalFailureCode(error, "slow_queries_unavailable")],
            cadence,
            now,
          );
        }
        cadence.lastSlowQueriesAt = now;
      }

      let tableDataForAlerts: TableCapacityEntry[] | null = null;
      if (
        (cadence.lastCapacityAt === null || now - cadence.lastCapacityAt >= CAPACITY_INTERVAL_MS) &&
        retryAfter("capacity") <= now
      ) {
        try {
          const result = await this.collector.collectDatabaseCapacity(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(connectionId, "capacity", result.limitations ?? ["unknown"], cadence, now);
          } else {
            const previousCapacity = this.historyStore.readLatest<CapacityResponse>(`capacity:${connectionId}`)?.value;
            const databases = (result.databases ?? []).map((entry) => ({
              ...entry,
              connectionId: entry.connectionId || connectionId,
              capturedAt: entry.capturedAt || now,
            }));
            const tables =
              result.tables === undefined
                ? previousCapacity?.tables ?? []
                : result.tables.map((entry) => ({
                    ...entry,
                    connectionId: entry.connectionId || connectionId,
                    capturedAt: entry.capturedAt || now,
                  }));
            const tablesDatabase =
              result.tables === undefined ? previousCapacity?.tablesDatabase ?? null : result.tablesDatabase ?? null;
            const responseLimitations = mergeCapabilityLimitations(
              previousCapacity?.limitations ?? [],
              toCapabilityLimitations(result.limitations ?? []),
            );
            const response: CapacityResponse = {
              connectionId,
              capturedAt: now,
              databases,
              totalSizeBytes: result.totalSizeBytes,
              tablesDatabase,
              tables,
              limitations: responseLimitations,
            };
            this.historyStore.writeLatest(`capacity:${connectionId}`, response, now);
            this.updateLimitationSource(connectionId, "capacity", result.limitations ?? [], now);
            if (result.tables !== undefined && tablesDatabase) {
              this.historyStore.writeLatest<TableCacheValue>(
                `tables:${connectionId}:${tablesDatabase}`,
                { tables, tablesDatabase, limitations: toCapabilityLimitations(result.limitations ?? []) },
                now,
              );
            }
            this.historyStore.appendSample(connectionId, {
              timestamp: now,
              intervalSec: Math.max(intervalSec, CAPACITY_INTERVAL_MS / 1_000),
              scope: "capacity",
              values: { ...emptyMetricValues(), total_size_bytes: result.totalSizeBytes },
            });
            tableDataForAlerts = tables.length > 0 ? tables : null;
            this.clearOptionalFailure(cadence, "capacity");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "capacity",
            [optionalFailureCode(error, "unknown")],
            cadence,
            now,
          );
        }
        cadence.lastCapacityAt = now;
      }

      if (
        values.lock_waiters !== null &&
        values.lock_waiters > 0 &&
        retryAfter("blocking") <= now
      ) {
        try {
          const result = await this.collector.collectBlocking(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(
              connectionId,
              "blocking",
              result.limitations ?? ["session_tx_details_unavailable"],
              cadence,
              now,
            );
          } else {
            const response: BlockingResponse = {
              connectionId,
              capturedAt: now,
              entries: (result.entries ?? []).map((entry) => ({
                ...entry,
                connectionId: entry.connectionId || connectionId,
                capturedAt: entry.capturedAt || now,
              })),
              limitations: toCapabilityLimitations(result.limitations ?? []),
            };
            this.historyStore.writeLatest(`blocking:${connectionId}`, response, now);
            this.updateLimitationSource(connectionId, "blocking", result.limitations ?? [], now);
            this.clearOptionalFailure(cadence, "blocking");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "blocking",
            [optionalFailureCode(error, "session_tx_details_unavailable")],
            cadence,
            now,
          );
        }
      }

      const replicationInterval = cadence.replicationConfigured
        ? REPLICATION_ACTIVE_INTERVAL_MS
        : REPLICATION_INTERVAL_MS;
      if (
        (cadence.lastReplicationProbeAt === null || now - cadence.lastReplicationProbeAt >= replicationInterval) &&
        retryAfter("replication") <= now
      ) {
        try {
          const result = await this.collector.collectReplication(connection, { now });
          if (result.ok === false) {
            this.markOptionalFailure(
              connectionId,
              "replication",
              result.limitations ?? ["replication_status_denied"],
              cadence,
              now,
            );
          } else {
            const status: ReplicationStatus = { state: result.state, lagSec: result.lagSec };
            this.replication.set(connectionId, status);
            this.historyStore.writeLatest(`replication:${connectionId}`, status, now);
            this.updateLimitationSource(connectionId, "replication", result.limitations ?? [], now);
            cadence.replicationConfigured = result.state !== "not_configured";
            this.historyStore.appendSample(connectionId, {
              timestamp: now,
              intervalSec: Math.max(
                intervalSec,
                cadence.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_MS / 1_000 : REPLICATION_INTERVAL_MS / 1_000,
              ),
              scope: "replication",
              values: { ...emptyMetricValues(), replication_lag_sec: result.lagSec },
            });
            this.clearOptionalFailure(cadence, "replication");
          }
        } catch (error) {
          this.markOptionalFailure(
            connectionId,
            "replication",
            [optionalFailureCode(error, "replication_status_denied")],
            cadence,
            now,
          );
        }
        cadence.lastReplicationProbeAt = now;
      }

      this.writeCadence(connectionId, cadence, now);

      const capacitySnapshot = this.historyStore.readLatest<CapacityResponse>(`capacity:${connectionId}`)?.value;
      const tablesForAlerts = tableDataForAlerts ?? capacitySnapshot?.tables ?? null;
      const recentSamples = this.historyStore.readSamples(connectionId, now - DAY_MS, now + 1);
      const replicationCadenceSec = Math.max(
        intervalSec,
        cadence.replicationConfigured ? REPLICATION_ACTIVE_INTERVAL_MS / 1_000 : REPLICATION_INTERVAL_MS / 1_000,
      );
      this.alertState = evaluateAlerts(this.alertState, {
        connectionId,
        environment: connSettings.environment,
        now,
        intervalSec,
        metrics: values,
        failure: null,
        replication: this.replication.get(connectionId) ?? null,
        tables: tablesForAlerts,
        medianResponseMs24h: medianResponseMs(recentSamples),
        longestLockWaitSec: core.longestLockWaitSec ?? null,
        longestIdleInTxSec: core.longestIdleInTxSec ?? null,
        cacheAccessesDelta: core.cacheAccessesDelta ?? null,
        tempTablesDelta: core.tempTablesDelta ?? null,
        replicationIntervalSec: replicationCadenceSec,
      });
      this.saveAlertState(now);
      return true;
    } catch (error) {
      const failure = toFailure(error);
      const runtime = this.runtimeState(connectionId);
      if (
        failure.code === "connection_failed" ||
        failure.code === "connection_denied" ||
        failure.code === "query_failed"
      ) {
        runtime.lastError = failure;
      }
      const cadence = this.readCadence(connectionId);
      this.alertState = evaluateAlerts(this.alertState, {
        connectionId,
        environment: connSettings.environment,
        now,
        intervalSec,
        metrics: null,
        failure,
        replication: this.replication.get(connectionId) ?? null,
        tables: null,
        medianResponseMs24h: null,
        replicationIntervalSec: cadence.replicationConfigured
          ? REPLICATION_ACTIVE_INTERVAL_MS / 1_000
          : REPLICATION_INTERVAL_MS / 1_000,
      });
      this.saveAlertState(now);
      return false;
    }
  }

  private markOptionalFailure(
    connectionId: string,
    source: OptionalQuerySource,
    codes: CapabilityLimitationCode[],
    cadence: CadenceState,
    now: number,
  ): void {
    this.updateLimitationSource(connectionId, source, codes, now);
    cadence.retryAfter = { ...(cadence.retryAfter ?? {}), [source]: now + OPTIONAL_RETRY_MS };
  }

  private clearOptionalFailure(cadence: CadenceState, source: OptionalQuerySource): void {
    if (!cadence.retryAfter) return;
    const next = { ...cadence.retryAfter };
    delete next[source];
    cadence.retryAfter = next;
  }

  private readCadence(connectionId: string): CadenceState {
    const saved = this.historyStore.readLatest<CadenceState>(`cadence:${connectionId}`)?.value;
    return saved ? { ...defaultCadence(), ...saved } : defaultCadence();
  }

  private writeCadence(connectionId: string, cadence: CadenceState, now: number): void {
    this.historyStore.writeLatest(`cadence:${connectionId}`, cadence, now);
  }
}

function normEngine(dbType: string): boolean {
  return normalizeEngine(dbType) !== null;
}

function mergeCapabilityLimitations(
  first: readonly CapabilityLimitation[],
  second: readonly CapabilityLimitation[],
): CapabilityLimitation[] {
  const byCode = new Map<CapabilityLimitationCode, CapabilityLimitation>();
  for (const item of [...first, ...second]) {
    if (!byCode.has(item.code)) byCode.set(item.code, item);
  }
  return [...byCode.values()];
}


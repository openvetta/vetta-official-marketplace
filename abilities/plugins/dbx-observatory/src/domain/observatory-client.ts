import type { Disposable, PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import manifest from "../../plugin.json";
import {
  ROUTES,
  SERVICE_BUNDLE,
  SERVICE_CREDENTIAL_ID,
  SERVICE_ID,
  type AlertsResponse,
  type BlockingResponse,
  type CapacityQuery,
  type CapacityResponse,
  type ConnectionsResponse,
  type HealthResponse,
  type OverviewResponse,
  type SampleNowRequest,
  type SeriesQuery,
  type SeriesResponse,
  type ServiceErrorResponse,
  type ServiceFailure,
  type SettingsResponse,
  type SettingsUpdate,
  type SlowQueriesResponse,
} from "../../service/src/contract";

const PLATFORMS: Record<string, { artifacts: ReadonlyArray<{ destination: string }> }> =
  manifest.providers.services[0]!.runtime.platforms;
const REQUEST_TIMEOUT_MS = 60_000;
const RESTART_BASE_DELAY_MS = 2_000;
const RESTART_MAX_DELAY_MS = 60_000;

export class ObservatoryRequestError extends Error {
  constructor(readonly failure: ServiceFailure) {
    super(failure.message);
    this.name = "ObservatoryRequestError";
  }
}

/** The read/write surface the workspace UI and Agent tools share; easy to replace in tests. */
export interface ObservatoryApi {
  /**
   * Reads the DBX connection list. `refresh` should only be true for an explicit user
   * action because it asks dbx-mcp for a fresh list and uses its call history; false
   * returns the service cache and only reads DBX when it has never been read before.
   */
  connections(refresh?: boolean): Promise<ConnectionsResponse>;
  overview(): Promise<OverviewResponse>;
  series(query: SeriesQuery): Promise<SeriesResponse>;
  slowQueries(connectionId: string): Promise<SlowQueriesResponse>;
  capacity(query: CapacityQuery): Promise<CapacityResponse>;
  blocking(connectionId: string): Promise<BlockingResponse>;
  alerts(): Promise<AlertsResponse>;
  getSettings(): Promise<SettingsResponse>;
  updateSettings(update: SettingsUpdate): Promise<SettingsResponse>;
  sampleNow(request?: SampleNowRequest): Promise<OverviewResponse>;
}

function withQuery(path: string, params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** The service bundle sits next to this script in dist/assets, wherever the host serves the package from. */
async function readBundle(loadedFrom: string): Promise<string> {
  const dist = loadedFrom.lastIndexOf("/dist/");
  if (dist < 0) throw new Error(`Cannot locate the plugin package from ${loadedFrom}`);
  const response = await fetch(`${loadedFrom.slice(0, dist)}/dist/assets/${SERVICE_BUNDLE}`);
  if (!response.ok) throw new Error(`The DBX observatory service is missing from the plugin package: HTTP ${response.status}`);
  return toBase64(new Uint8Array(await response.arrayBuffer()));
}

/** Installs, starts and talks to the local dbx service, restarting it after unexpected exits. */
export class ObservatoryServiceClient implements ObservatoryApi {
  private starting: Promise<PluginServiceStatus> | undefined;
  private statusWatch: Disposable | undefined;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private restartAttempt = 0;
  private disposed = false;

  constructor(
    private readonly services: PluginContext["services"],
    private readonly loadedFrom: string,
  ) {}

  async start(): Promise<PluginServiceStatus> {
    if (this.disposed) throw new Error("The DBX observatory client was disposed.");
    this.watchStatus();
    const status = await this.ensureStarted();
    this.restartAttempt = 0;
    return status;
  }

  /** Installs the bundled service when needed and starts it. Concurrent callers share one run. */
  ensureStarted(): Promise<PluginServiceStatus> {
    this.starting ??= this.startService().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  stop(): Promise<PluginServiceStatus> {
    return this.services.stop(SERVICE_ID);
  }

  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>("GET", "/health");
  }

  connections(refresh = false): Promise<ConnectionsResponse> {
    return this.request<ConnectionsResponse>(
      "GET",
      withQuery(ROUTES.connections.path, refresh ? { refresh: 1 } : {}),
    );
  }

  overview(): Promise<OverviewResponse> {
    return this.request<OverviewResponse>("GET", ROUTES.overview.path);
  }

  series(query: SeriesQuery): Promise<SeriesResponse> {
    return this.request<SeriesResponse>(
      "GET",
      withQuery(ROUTES.series.path, {
        connectionId: query.connectionId,
        metric: query.metric,
        from: query.from,
        to: query.to,
        stepSec: query.stepSec,
      }),
    );
  }

  slowQueries(connectionId: string): Promise<SlowQueriesResponse> {
    return this.request<SlowQueriesResponse>(
      "GET",
      withQuery(ROUTES.slowQueries.path, { connectionId }),
    );
  }

  capacity(query: CapacityQuery): Promise<CapacityResponse> {
    return this.request<CapacityResponse>(
      "GET",
      withQuery(ROUTES.capacity.path, {
        connectionId: query.connectionId,
        database: query.database,
      }),
    );
  }

  blocking(connectionId: string): Promise<BlockingResponse> {
    return this.request<BlockingResponse>("GET", withQuery(ROUTES.blocking.path, { connectionId }));
  }

  alerts(): Promise<AlertsResponse> {
    return this.request<AlertsResponse>("GET", ROUTES.alerts.path);
  }

  getSettings(): Promise<SettingsResponse> {
    return this.request<SettingsResponse>("GET", ROUTES.settingsGet.path);
  }

  updateSettings(update: SettingsUpdate): Promise<SettingsResponse> {
    return this.request<SettingsResponse>("PUT", ROUTES.settingsPut.path, update);
  }

  sampleNow(request: SampleNowRequest = {}): Promise<OverviewResponse> {
    return this.request<OverviewResponse>("POST", ROUTES.sampleNow.path, request);
  }

  /** Stops watching and restarting; the service itself is left to the host during reloads. */
  dispose(): void {
    this.disposed = true;
    this.clearRestart();
    this.statusWatch?.dispose();
    this.statusWatch = undefined;
  }

  private watchStatus(): void {
    this.statusWatch ??= this.services.onStatusChange((status) => {
      if (status.serviceId !== SERVICE_ID || this.disposed) return;
      if (status.phase === "ready") {
        this.restartAttempt = 0;
        this.clearRestart();
        return;
      }
      if (status.phase === "failed") this.scheduleRestart();
    });
  }

  private scheduleRestart(): void {
    if (this.disposed || this.restartTimer !== undefined) return;
    const delay = Math.min(RESTART_MAX_DELAY_MS, RESTART_BASE_DELAY_MS * 2 ** this.restartAttempt);
    this.restartAttempt += 1;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      if (this.disposed) return;
      void this.ensureStarted()
        .then(() => {
          this.restartAttempt = 0;
        })
        .catch(() => {
          this.scheduleRestart();
        });
    }, delay);
  }

  private clearRestart(): void {
    if (this.restartTimer === undefined) return;
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
  }

  private async startService(): Promise<PluginServiceStatus> {
    let status = await this.services.getStatus(SERVICE_ID);
    if (status.phase === "ready") return status;
    if (!status.installed) {
      // After an update the previous version may still be running, and Vetta will not install over it.
      await this.services.stop(SERVICE_ID);
      const { tag } = await this.services.getPlatform();
      const destination = PLATFORMS[tag]?.artifacts[0]?.destination;
      if (!destination) throw new Error(`Unsupported platform: ${tag}`);
      status = await this.services.install(SERVICE_ID, [{ destination, data: await readBundle(this.loadedFrom) }]);
      if (!status.installed) throw new Error(status.message ?? "The DBX observatory service could not be installed");
    }
    status = await this.services.start(SERVICE_ID);
    if (status.phase !== "ready") throw new Error(status.message ?? `The DBX observatory service did not start (${status.phase})`);
    return status;
  }

  private async request<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
    const response = await this.services.request<T | ServiceErrorResponse>(SERVICE_ID, {
      path,
      method,
      body,
      credentialId: SERVICE_CREDENTIAL_ID,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    if (!response.ok) {
      const failure = (response.body as ServiceErrorResponse | undefined)?.error ?? {
        code: "unknown",
        message: `HTTP ${response.status}`,
      };
      throw new ObservatoryRequestError(failure);
    }
    return response.body as T;
  }
}

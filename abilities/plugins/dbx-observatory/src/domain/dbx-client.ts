import type { Disposable, PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import manifest from "../../plugin.json";
import {
  DEFAULT_QUERY_TIMEOUT_SEC,
  ROUTES,
  SERVICE_BUNDLE,
  SERVICE_CREDENTIAL_ID,
  SERVICE_ID,
  type ConnectionsResponse,
  type DbxSettings,
  type ExecuteRequest,
  type ExecuteResponse,
  type ExplainRequest,
  type ExplainResponse,
  type QueryRequest,
  type SchemaRequest,
  type SchemaResponse,
  type ServiceErrorResponse,
  type ServiceFailure,
  type SettingsUpdate,
  type StatementResult,
} from "../../service/src/contract";

const PLATFORMS: Record<string, { artifacts: ReadonlyArray<{ destination: string }> }> =
  manifest.providers.services[0]!.runtime.platforms;
const RESTART_BASE_DELAY_MS = 2_000;
const RESTART_MAX_DELAY_MS = 60_000;

export class DbxRequestError extends Error {
  constructor(readonly failure: ServiceFailure) {
    super(failure.message);
    this.name = "DbxRequestError";
  }
}

export function toFailure(error: unknown): ServiceFailure {
  if (error instanceof DbxRequestError) return error.failure;
  return { code: "unknown", message: error instanceof Error ? error.message : String(error) };
}

/** What the cards, tools and settings page need; easy to replace in tests. */
export interface DbxApi {
  connections(refresh?: boolean): Promise<ConnectionsResponse>;
  query(request: QueryRequest): Promise<StatementResult>;
  /** Runs SQL that may write. Call only after the user allowed it. */
  execute(request: ExecuteRequest): Promise<ExecuteResponse>;
  explain(request: ExplainRequest): Promise<ExplainResponse>;
  schema(request: SchemaRequest): Promise<SchemaResponse>;
  settings(): Promise<DbxSettings>;
  updateSettings(update: SettingsUpdate): Promise<DbxSettings>;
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
  if (!response.ok) throw new Error(`The DBX service is missing from the plugin package: HTTP ${response.status}`);
  return toBase64(new Uint8Array(await response.arrayBuffer()));
}

/** Installs, starts and talks to the local dbx service, restarting it after unexpected exits. */
export class DbxServiceClient implements DbxApi {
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
    if (this.disposed) throw new Error("The DBX client was disposed.");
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

  connections(refresh = false): Promise<ConnectionsResponse> {
    return this.request(ROUTES.connections, { refresh });
  }

  query(request: QueryRequest): Promise<StatementResult> {
    return this.request(ROUTES.query, request, request.timeoutSec);
  }

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    // Failing to start means nothing was sent; anything lost after that has an unknown outcome.
    await this.ensureStarted();
    try {
      return await this.request<ExecuteResponse>(ROUTES.execute, request, request.timeoutSec);
    } catch (error) {
      if (error instanceof DbxRequestError) throw error;
      throw new DbxRequestError({ ...toFailure(error), code: "write_outcome_unknown" });
    }
  }

  explain(request: ExplainRequest): Promise<ExplainResponse> {
    return this.request(ROUTES.explain, request);
  }

  schema(request: SchemaRequest): Promise<SchemaResponse> {
    return this.request(ROUTES.schema, request);
  }

  settings(): Promise<DbxSettings> {
    return this.request(ROUTES.settingsGet);
  }

  updateSettings(update: SettingsUpdate): Promise<DbxSettings> {
    return this.request(ROUTES.settingsPut, update);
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
      if (!status.installed) throw new Error(status.message ?? "The DBX service could not be installed");
    }
    status = await this.services.start(SERVICE_ID);
    if (status.phase !== "ready") throw new Error(status.message ?? `The DBX service did not start (${status.phase})`);
    return status;
  }

  private async request<T>(
    route: { method: "GET" | "POST" | "PUT"; path: string },
    body?: unknown,
    timeoutSec = DEFAULT_QUERY_TIMEOUT_SEC,
  ): Promise<T> {
    await this.ensureStarted();
    const response = await this.services.request<T | ServiceErrorResponse>(SERVICE_ID, {
      path: route.path,
      method: route.method,
      body,
      credentialId: SERVICE_CREDENTIAL_ID,
      // Longer than the service's own limit, so its explanation arrives instead of a bare timeout.
      timeoutMs: timeoutSec * 1_000 + 20_000,
    });
    if (!response.ok) {
      throw new DbxRequestError(
        (response.body as ServiceErrorResponse | undefined)?.error ?? { code: "unknown", message: `HTTP ${response.status}` },
      );
    }
    return response.body as T;
  }
}

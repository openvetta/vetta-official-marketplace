import type { Disposable, PluginContext, PluginServiceStatus, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { loadAutoStart, saveAutoStart } from "./auto-start-preference";
import { SERVICE_ID, WORKSPACE_VIEW_ID } from "./constants";
import { parseProxyOverview, PROXY_OVERVIEW_PATH, type ProxyActivity } from "./domain/proxy-activity";
import { countSwitchedOn } from "./domain/provider-routing";
import { toDisplayErrorMessage } from "./error-message";
import { gatewayModels, PROXY_GATEWAY, type PluginGatewayProvider } from "./gateway-contract";
import { createProxyConfigSync, ensureServiceStarted } from "./service-runtime";

const PROVIDER_POLL_MS = 5_000;
/** With no page open the list is read once a minute: enough for a model added in Vetta to get its window. */
const BACKGROUND_POLL_TICKS = 12;
const ACTIVITY_TIMEOUT_MS = 10_000;

export type BillionContext = {
  /** The providers Vetta can route, as last read from it; undefined before the first read. */
  readonly providers: readonly PluginGatewayProvider[] | undefined;
  /** Reads the provider list from Vetta again. */
  refreshProviders(): Promise<readonly PluginGatewayProvider[]>;
  /** Switches compression for one provider; resolves to whether it is on afterwards. */
  setProviderEnabled(providerId: string, enabled: boolean): Promise<boolean>;
  getServiceStatus(): Promise<PluginServiceStatus>;
  startService(): Promise<void>;
  stopService(): Promise<void>;
  restartService(): Promise<void>;
  /** What the running proxy reports about the conversations that went through it. */
  readActivity(): Promise<ProxyActivity>;
  openDashboard(): Promise<void>;
  openLink(url: string): Promise<void>;
  openWorkspace(): void;
  setWorkspaceHeader(header: PluginWorkspaceViewHeader | null): void;
  /** Surfaces a failure as a host toast with the original error attached. */
  reportError(messageKey: string, error: unknown): void;
  onProvidersChange(listener: () => void): Disposable;
  onServiceStatus(listener: (status: PluginServiceStatus) => void): Disposable;
  /** On activation: bring the service back when a provider is switched on and the user did not stop it. */
  resume(): Promise<void>;
  dispose(): Promise<void>;
};

/**
 * The plugin's one application surface: activation and both UI surfaces go
 * through it. Vetta owns the provider list and the switches; this keeps the
 * service and the proxy's model windows in step with them.
 */
export function createBillionContext(context: PluginContext): BillionContext {
  const models = gatewayModels(context);
  const syncConfig = createProxyConfigSync(context);
  const listeners = new Set<() => void>();
  let providers: PluginGatewayProvider[] | undefined;
  let snapshot: string | undefined;
  let serviceReady = false;
  let active = true;
  let upkeepQueued = false;
  let upkeepFailure: string | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const serialized = <T,>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };

  async function readProviders(): Promise<PluginGatewayProvider[]> {
    const next = await models.listGatewayProviders();
    const serializedList = JSON.stringify(next);
    if (serializedList !== snapshot) {
      snapshot = serializedList;
      providers = next;
      for (const listener of listeners) listener();
    }
    return next;
  }

  /**
   * Background upkeep: Vetta has no change event for the provider list, so it is
   * read again and the proxy's model windows follow. A failure is reported once,
   * not on every poll.
   */
  function keepInSync(): void {
    if (!active || upkeepQueued) return;
    upkeepQueued = true;
    void serialized(async () => syncConfig(await readProviders()))
      .then(
        () => { upkeepFailure = undefined; },
        (error: unknown) => {
          const failure = toDisplayErrorMessage(error);
          if (!active || failure === upkeepFailure) return;
          upkeepFailure = failure;
          context.ui.notify({ message: context.i18n.t("error.sync"), error, variant: "error" });
        }
      )
      .finally(() => { upkeepQueued = false; });
  }

  const subscription = context.services.onStatusChange((status) => {
    serviceReady = status.phase === "ready";
    if (serviceReady) keepInSync();
  });
  // Nothing to keep in step while the proxy is down and nobody is looking.
  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    if (listeners.size > 0 || (serviceReady && tick % BACKGROUND_POLL_TICKS === 0)) keepInSync();
  }, PROVIDER_POLL_MS);

  async function start(list: readonly PluginGatewayProvider[]): Promise<void> {
    const status = await ensureServiceStarted(context, list);
    if (status.phase !== "ready" && status.phase !== "starting") throw new Error(status.message ?? "The service did not start");
    await syncConfig(list);
  }

  return {
    get providers() { return providers; },
    refreshProviders: () => readProviders(),
    setProviderEnabled: (providerId, enabled) => serialized(async () => {
      if (!enabled) {
        await models.setProviderGateway(providerId, null);
        await readProviders();
        return false;
      }
      await start(await readProviders());
      const on = await models.setProviderGateway(providerId, PROXY_GATEWAY);
      // Asking for compression is asking for the service: an earlier Stop no longer holds.
      if (on) await saveAutoStart(context, true);
      await readProviders();
      return on;
    }),
    getServiceStatus: () => context.services.getStatus(SERVICE_ID),
    startService: () => serialized(async () => {
      await saveAutoStart(context, true);
      await start(await readProviders());
    }),
    stopService: () => serialized(async () => {
      await saveAutoStart(context, false);
      await context.services.stop(SERVICE_ID);
    }),
    restartService: () => serialized(async () => {
      await context.services.restart(SERVICE_ID);
    }),
    async readActivity() {
      const response = await context.services.request<unknown>(SERVICE_ID, {
        path: PROXY_OVERVIEW_PATH,
        responseType: "json",
        timeoutMs: ACTIVITY_TIMEOUT_MS
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
      return parseProxyOverview(response.body);
    },
    async openDashboard() {
      const { baseUrl } = await context.services.connection(SERVICE_ID);
      await context.ui.openExternal(`${baseUrl}/`);
    },
    openLink: (url) => context.ui.openExternal(url),
    openWorkspace: () => context.ui.openWorkspaceView(WORKSPACE_VIEW_ID),
    setWorkspaceHeader: (header) => context.ui.setWorkspaceViewHeader(WORKSPACE_VIEW_ID, header),
    reportError: (messageKey, error) => context.ui.notify({ message: context.i18n.t(messageKey), error, variant: "error" }),
    onProvidersChange(listener) {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
    onServiceStatus: (listener) => context.services.onStatusChange(listener),
    resume: () => serialized(async () => {
      serviceReady = (await context.services.getStatus(SERVICE_ID)).phase === "ready";
      const list = await readProviders();
      if (countSwitchedOn(list) > 0 && (await loadAutoStart(context))) await start(list);
      else await syncConfig(list);
    }),
    async dispose() {
      active = false;
      clearInterval(timer);
      subscription.dispose();
      await queue;
    }
  };
}

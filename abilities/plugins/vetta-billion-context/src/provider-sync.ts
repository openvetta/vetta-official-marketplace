import type { PluginContext, PluginModelProviderConfig } from "@vetta-org/plugin-sdk";
import { SERVICE_ID } from "./constants";
import { buildOwnedProviders } from "./domain/provider-snapshot";
import type { Upstream } from "./domain/upstream";
import { loadKeys, loadUpstreams } from "./upstream-store";

const POLL_INTERVAL_MS = 1_000;
const RETRY_DELAY_MS = 10_000;

export type ProviderSync = {
  /** Rebuilds and publishes the owned provider set; resolves when the host holds it. */
  reconcile(): Promise<void>;
  /** Number of providers the last successful publish carried. */
  readonly publishedCount: number | undefined;
  readonly error: unknown;
  /** The loopback address the proxy currently answers on, when it is ready. */
  readonly serviceBaseUrl: string | undefined;
  onChange(listener: () => void): { dispose(): void };
  dispose(): Promise<void>;
};

/**
 * Keeps the host's owned provider set equal to the plugin's own truth.
 *
 * The proxy gets a new port on every start, so the set is republished whenever the
 * service becomes ready or its address changes, and after every edit. While the
 * service is down the address is unknown, so only deletions are applied: a removed
 * upstream must not keep its key in the host's provider config.
 */
export function maintainProviders(context: PluginContext): ProviderSync {
  const listeners = new Set<() => void>();
  let active = true;
  let queue: Promise<void> = Promise.resolve();
  let lastPublished: string | undefined;
  let publishedCount: number | undefined;
  let serviceBaseUrl: string | undefined;
  let observedBaseUrl: string | undefined;
  let retryAt = 0;
  let lastError: unknown;
  let timer: ReturnType<typeof setInterval> | undefined;

  const emit = () => { for (const listener of listeners) listener(); };

  async function currentBaseUrl(): Promise<string | undefined> {
    const status = await context.services.getStatus(SERVICE_ID);
    if (status.phase !== "ready") return undefined;
    return (await context.services.connection(SERVICE_ID)).baseUrl;
  }

  /** Providers to keep while the address is unknown: only upstreams that still exist, at their old address. */
  async function withoutRemoved(upstreams: readonly Upstream[], keys: Map<string, string>) {
    const owned = await context.models.listOwnedProviders();
    const kept: Record<string, PluginModelProviderConfig> = {};
    for (const upstream of upstreams) {
      const published = owned[upstream.id];
      if (!published?.baseUrl) continue;
      const rebuilt = buildOwnedProviders([upstream], keys, "")[upstream.id]!;
      kept[upstream.id] = { ...rebuilt, baseUrl: published.baseUrl };
    }
    return kept;
  }

  async function publish(): Promise<void> {
    const upstreams = await loadUpstreams(context);
    const keys = await loadKeys(context, upstreams);
    serviceBaseUrl = await currentBaseUrl();
    const providers: Record<string, PluginModelProviderConfig> = serviceBaseUrl
      ? buildOwnedProviders(upstreams, keys, serviceBaseUrl)
      : await withoutRemoved(upstreams, keys);
    const serialized = JSON.stringify(providers);
    if (serialized === lastPublished) return;
    await context.models.replaceOwnedProviders(providers);
    lastPublished = serialized;
    publishedCount = Object.keys(providers).length;
  }

  function reconcile(): Promise<void> {
    const run = queue.then(async () => {
      if (!active) return;
      try {
        await publish();
        lastError = undefined;
      } catch (error) {
        lastError = error;
        retryAt = Date.now() + RETRY_DELAY_MS;
        context.ui.notify({ message: context.i18n.t("error.publish"), error, variant: "error" });
        throw error;
      } finally {
        emit();
      }
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function observe(): Promise<void> {
    if (!active) return;
    const base = await currentBaseUrl();
    const retry = lastError !== undefined && Date.now() >= retryAt;
    if (base === observedBaseUrl && !retry) return;
    observedBaseUrl = base;
    await reconcile().catch(() => undefined);
  }

  const subscription = context.services.onStatusChange(() => { void observe().catch(() => undefined); });
  timer = setInterval(() => { void observe().catch(() => undefined); }, POLL_INTERVAL_MS);
  void reconcile().catch(() => undefined);

  return {
    reconcile,
    get publishedCount() { return publishedCount; },
    get error() { return lastError; },
    get serviceBaseUrl() { return serviceBaseUrl; },
    onChange(listener) {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
    async dispose() {
      active = false;
      if (timer !== undefined) clearInterval(timer);
      subscription.dispose();
      await queue;
    }
  };
}

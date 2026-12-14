import type { Disposable, PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { SERVICE_ID } from "./constants";
import { newUpstreamId, type Upstream, type UpstreamModel } from "./domain/upstream";
import { parseUpstreamDraft, type UpstreamDraft, type UpstreamDraftErrors } from "./domain/upstream-draft";
import { fetchUpstreamModels } from "./model-discovery";
import { maintainProviders } from "./provider-sync";
import { ensureServiceStarted, writeProxyConfig } from "./service-runtime";
import { deleteKey, keySecretName, loadAutoStart, loadKeys, loadUpstreams, saveAutoStart, saveKey, saveUpstreams } from "./upstream-store";

export type SaveResult = { ok: true } | { ok: false; errors: UpstreamDraftErrors };

export type BillionContext = {
  listUpstreams(): Promise<Upstream[]>;
  hasStoredKey(upstreamId: string): Promise<boolean>;
  saveUpstream(draft: UpstreamDraft): Promise<SaveResult>;
  removeUpstream(upstreamId: string): Promise<void>;
  fetchModels(draft: Pick<UpstreamDraft, "protocol" | "baseUrl" | "apiKey" | "id">): Promise<UpstreamModel[]>;
  getServiceStatus(): Promise<PluginServiceStatus>;
  startService(): Promise<void>;
  stopService(): Promise<void>;
  restartService(): Promise<void>;
  openDashboard(): Promise<void>;
  openLink(url: string): Promise<void>;
  syncProviders(): Promise<void>;
  /** Surfaces a failure as a host toast with the original error attached. */
  reportError(messageKey: string, error: unknown): void;
  readonly publishedCount: number | undefined;
  readonly syncError: unknown;
  onChange(listener: () => void): Disposable;
  onServiceStatus(listener: (status: PluginServiceStatus) => void): Disposable;
  dispose(): Promise<void>;
};

/**
 * The plugin's one application surface: UI and activation both go through it, so
 * an edit always ends the same way (storage, proxy config, owned providers).
 */
export function createBillionContext(context: PluginContext): BillionContext {
  const sync = maintainProviders(context);
  let mutations: Promise<unknown> = Promise.resolve();
  const serialized = <T,>(task: () => Promise<T>): Promise<T> => {
    const run = mutations.then(task);
    mutations = run.catch(() => undefined);
    return run;
  };

  /** Brings the service, its config and the published providers in line with storage. */
  async function apply(upstreams: readonly Upstream[], options: { start: boolean }): Promise<void> {
    if (options.start && upstreams.length > 0 && (await loadAutoStart(context))) {
      await ensureServiceStarted(context, upstreams);
    }
    const status = await context.services.getStatus(SERVICE_ID);
    if (status.installed && (await writeProxyConfig(context, upstreams)) && status.phase === "ready") {
      // The proxy reads its model windows at start; the port changes with the restart.
      await context.services.restart(SERVICE_ID);
    }
    await sync.reconcile();
  }

  return {
    listUpstreams: () => loadUpstreams(context),
    async hasStoredKey(upstreamId) {
      return Boolean(await context.secrets.get(keySecretName(upstreamId)));
    },
    saveUpstream: (draft) => serialized(async () => {
      const upstreams = await loadUpstreams(context);
      const stored = draft.id ? (await loadKeys(context, upstreams)).has(draft.id) : false;
      const parsed = parseUpstreamDraft(draft, stored);
      if (!parsed.ok) return parsed;
      const id = draft.id ?? newUpstreamId();
      const next: Upstream = { id, ...parsed.upstream };
      const existing = upstreams.some((item) => item.id === id);
      const updated = existing ? upstreams.map((item) => (item.id === id ? next : item)) : [...upstreams, next];
      if (parsed.apiKey) await saveKey(context, id, parsed.apiKey);
      await saveUpstreams(context, updated);
      await apply(updated, { start: true });
      return { ok: true };
    }),
    removeUpstream: (upstreamId) => serialized(async () => {
      const remaining = (await loadUpstreams(context)).filter((item) => item.id !== upstreamId);
      await saveUpstreams(context, remaining);
      await deleteKey(context, upstreamId);
      await apply(remaining, { start: false });
    }),
    async fetchModels(draft) {
      const key = draft.apiKey.trim() || (draft.id ? await context.secrets.get(keySecretName(draft.id)) : undefined) || "";
      return fetchUpstreamModels(context, { protocol: draft.protocol, baseUrl: draft.baseUrl, apiKey: key });
    },
    getServiceStatus: () => context.services.getStatus(SERVICE_ID),
    startService: () => serialized(async () => {
      await saveAutoStart(context, true);
      await ensureServiceStarted(context, await loadUpstreams(context));
    }),
    stopService: () => serialized(async () => {
      await saveAutoStart(context, false);
      await context.services.stop(SERVICE_ID);
    }),
    restartService: () => serialized(async () => {
      await context.services.restart(SERVICE_ID);
    }),
    async openDashboard() {
      const { baseUrl } = await context.services.connection(SERVICE_ID);
      await context.ui.openExternal(`${baseUrl}/`);
    },
    reportError: (messageKey, error) => context.ui.notify({ message: context.i18n.t(messageKey), error, variant: "error" }),
    openLink: (url) => context.ui.openExternal(url),
    syncProviders: () => serialized(() => sync.reconcile()),
    get publishedCount() { return sync.publishedCount; },
    get syncError() { return sync.error; },
    onChange: (listener) => sync.onChange(listener),
    onServiceStatus: (listener) => context.services.onStatusChange(listener),
    dispose: () => sync.dispose()
  };
}

/** On activation: bring the proxy back up when the user has upstreams and did not stop it. */
export async function resumeService(context: PluginContext): Promise<void> {
  const upstreams = await loadUpstreams(context);
  if (upstreams.length === 0 || !(await loadAutoStart(context))) return;
  await ensureServiceStarted(context, upstreams);
}

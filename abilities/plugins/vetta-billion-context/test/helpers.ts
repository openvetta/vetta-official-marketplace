import type { PluginContext, PluginModelProviderConfig, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { vi } from "vitest";

export const FIRST_ADDRESS = "http://127.0.0.1:41000";

/**
 * A host double that behaves like the real one where the plugin depends on it:
 * the proxy gets a new port on every start, owned providers are replaced as a
 * whole and read back with masked keys, secrets and storage persist.
 */
export function fixture(initial: Partial<PluginServiceStatus> = {}) {
  let port = 41000;
  let status: PluginServiceStatus = {
    serviceId: "proxy", phase: "ready", version: "0.1.219+vetta.1", installed: true, recentOutput: "", ...initial
  };
  const listeners = new Set<(next: PluginServiceStatus) => void>();
  const setStatus = (next: Partial<PluginServiceStatus>) => {
    status = { ...status, ...next };
    for (const listener of listeners) listener(status);
    return status;
  };
  const address = () => `http://127.0.0.1:${port}`;
  const secrets = new Map<string, string>();
  const storage = new Map<string, string>();
  const dataFiles = new Map<string, string>();
  let owned: Record<string, PluginModelProviderConfig> = {};

  const replaceOwnedProviders = vi.fn(async (providers: Record<string, PluginModelProviderConfig>) => {
    owned = structuredClone(providers);
  });
  const listOwnedProviders = vi.fn(async () =>
    Object.fromEntries(Object.entries(owned).map(([id, provider]) => [id, { ...provider, apiKey: provider.apiKey ? "********" : "" }])));
  const openExternal = vi.fn(async () => undefined);
  const request = vi.fn(async (_id: string, _request: unknown) => ({ ok: true, status: 200, statusText: "OK", headers: {}, body: {} as unknown }));

  const services = {
    getPlatform: vi.fn(async () => ({ tag: "darwin-arm64" as const })),
    getStatus: vi.fn(async () => status),
    install: vi.fn(async () => setStatus({ installed: true, phase: "stopped" })),
    start: vi.fn(async () => { port += 1; return setStatus({ phase: "ready" }); }),
    stop: vi.fn(async () => setStatus({ phase: "stopped" })),
    restart: vi.fn(async () => { port += 1; return setStatus({ phase: "ready" }); }),
    connection: vi.fn(async () => ({ baseUrl: address() })),
    request,
    readDataFile: vi.fn(async (_id: string, path: string) => dataFiles.get(path) ?? null),
    writeDataFile: vi.fn(async (_id: string, path: string, data: string) => { dataFiles.set(path, data); }),
    reportReady: vi.fn(),
    onStatusChange: (listener: (next: PluginServiceStatus) => void) => {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    }
  };
  const context = {
    services,
    models: { replaceOwnedProviders, listOwnedProviders },
    secrets: {
      get: vi.fn(async (key: string) => secrets.get(key)),
      set: vi.fn(async (key: string, value: string) => { secrets.set(key, value); }),
      delete: vi.fn(async (key: string) => { secrets.delete(key); })
    },
    storage: {
      readFile: vi.fn(async (path: string) => storage.get(path) ?? null),
      writeFile: vi.fn(async (path: string, data: string) => { storage.set(path, data); return { revision: "r", changedPaths: [path] }; })
    },
    ui: { notify: vi.fn(), openExternal },
    i18n: { t: (key: string) => key }
  } as unknown as PluginContext;

  return {
    context, services, replaceOwnedProviders, listOwnedProviders, openExternal, request, secrets, storage, dataFiles,
    /** The proxy answers on a new port, as after any restart. */
    moveService: () => { port += 1000; setStatus({ phase: "ready" }); return address(); },
    setStatus,
    address,
    published: () => structuredClone(owned),
    proxyConfig: () => {
      const raw = dataFiles.get("config/billion-context/billion-context.json");
      return raw === undefined ? undefined : JSON.parse(raw) as { providers: Record<string, { models: Record<string, { context?: number; output?: number }> }> } & Record<string, unknown>;
    }
  };
}

export const DEEPSEEK_DRAFT = {
  name: "DeepSeek",
  protocol: "openai-completions" as const,
  baseUrl: "https://api.deepseek.com/v1/",
  apiKey: "sk-deepseek",
  models: [{ id: "deepseek-chat", name: "DeepSeek Chat", contextWindow: "128000", maxTokens: "8192" }]
};

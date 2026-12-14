import type { PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { vi } from "vitest";
import type { PluginGatewayProvider, PluginProviderGateway } from "../src/gateway-contract";

const PROXY_CONFIG = "config/billion-context/billion-context.json";

export const DEEPSEEK: PluginGatewayProvider = {
  id: "deepseek",
  displayName: "DeepSeek",
  models: [
    { id: "deepseek-chat", name: "DeepSeek Chat", api: "openai-completions", baseUrl: "https://api.deepseek.com/v1/", contextWindow: 128000, maxTokens: 8192 },
    { id: "deepseek-reasoner", name: "DeepSeek Reasoner", api: "openai-completions", baseUrl: "https://api.deepseek.com/v1/", contextWindow: 64000 }
  ]
};

export const CLAUDE: PluginGatewayProvider = {
  id: "anthropic",
  displayName: "Anthropic",
  models: [{ id: "claude-sonnet", name: "Claude Sonnet", api: "anthropic-messages", baseUrl: "https://api.anthropic.com", contextWindow: 200000, maxTokens: 64000 }]
};

export const OVERVIEW = {
  overview: {
    sessions: 3,
    requests: 14,
    inputTokens: 133156,
    grossSavedTotal: 8049,
    foldsTotal: 1,
    recent: [{
      id: "sess-c", title: "Background note 1…", model: "mock-model", requests: 11, contextTokens: 14486,
      contextWindow: 40000, tokensSaved: 2892, foldCount: 1, lastSeen: "2026-12-14T07:31:19.790Z"
    }]
  },
  version: "0.1.219"
};

type FixtureOptions = {
  status?: Partial<PluginServiceStatus>;
  /** Providers configured in Vetta, without their switches. */
  providers?: PluginGatewayProvider[];
  /** Provider ids whose switch is already on, as Vetta persisted it. */
  switchedOn?: string[];
  /** Plugin storage as left by an earlier run. */
  storage?: Record<string, string>;
};

/**
 * A host double that behaves like the real one where the plugin depends on it:
 * Vetta owns the provider list and the switches, asks the user once per
 * provider before the first switch-on, and gives the proxy a new port on every
 * start. Storage and the service data directory persist across contexts.
 */
export function fixture(options: FixtureOptions = {}) {
  let port = 41000;
  let status: PluginServiceStatus = {
    serviceId: "proxy", phase: "ready", version: "0.1.219+vetta.1", installed: true, recentOutput: "", ...options.status
  };
  const statusListeners = new Set<(next: PluginServiceStatus) => void>();
  const setStatus = (next: Partial<PluginServiceStatus>) => {
    status = { ...status, ...next };
    for (const listener of statusListeners) listener(status);
    return status;
  };
  const address = () => `http://127.0.0.1:${port}`;
  const storage = new Map(Object.entries(options.storage ?? {}));
  const dataFiles = new Map<string, string>();
  let providers = structuredClone(options.providers ?? []);
  const gateways = new Map<string, PluginProviderGateway>();
  const confirmed = new Set<string>();
  for (const id of options.switchedOn ?? []) confirmed.add(id);
  let userAccepts = true;
  let overview: unknown = OVERVIEW;

  const listGatewayProviders = vi.fn(async (): Promise<PluginGatewayProvider[]> =>
    providers.map((provider) => {
      const gateway = gateways.get(provider.id);
      return structuredClone(gateway ? { ...provider, gateway } : provider);
    }));
  const setProviderGateway = vi.fn(async (providerId: string, gateway: PluginProviderGateway | null): Promise<boolean> => {
    if (gateway === null) {
      gateways.delete(providerId);
      return false;
    }
    if (!confirmed.has(providerId)) {
      if (!userAccepts) return false;
      confirmed.add(providerId);
    }
    gateways.set(providerId, structuredClone(gateway));
    return true;
  });
  for (const id of options.switchedOn ?? []) {
    gateways.set(id, { service: "proxy", path: "/bili/{baseUrl}", contextManagement: "external" });
  }

  const request = vi.fn(async (_id: string, req: { path: string; method?: string }) => {
    if (req.path === "/__bili/config/reload" && req.method === "POST") {
      return { ok: true, status: 200, statusText: "OK", headers: {}, body: '{"ok":true}' as unknown };
    }
    if (req.path === "/__bili/overview") return { ok: true, status: 200, statusText: "OK", headers: {}, body: overview };
    return { ok: false, status: 404, statusText: "Not Found", headers: {}, body: "" as unknown };
  });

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
      statusListeners.add(listener);
      return { dispose: () => { statusListeners.delete(listener); } };
    }
  };
  const ui = {
    notify: vi.fn(),
    openExternal: vi.fn(async () => undefined),
    openWorkspaceView: vi.fn(),
    setWorkspaceViewHeader: vi.fn()
  };
  const context = {
    services,
    models: { listGatewayProviders, setProviderGateway },
    storage: {
      readFile: vi.fn(async (path: string) => storage.get(path) ?? null),
      writeFile: vi.fn(async (path: string, data: string) => { storage.set(path, data); return { revision: "r", changedPaths: [path] }; })
    },
    ui,
    i18n: { t: (key: string) => key }
  } as unknown as PluginContext;

  return {
    context, services, ui, request, storage, listGatewayProviders, setProviderGateway,
    setStatus,
    address,
    /** The user answers No to Vetta's confirmation. */
    declineConfirmation: () => { userAccepts = false; },
    /** The user edits providers in Vetta's model settings. */
    setProviders: (next: PluginGatewayProvider[]) => { providers = structuredClone(next); },
    setOverview: (next: unknown) => { overview = next; },
    isSwitchedOn: (providerId: string) => gateways.has(providerId),
    reloads: () => request.mock.calls.filter(([, req]) => req.path === "/__bili/config/reload").length,
    proxyConfig: () => {
      const raw = dataFiles.get(PROXY_CONFIG);
      return raw === undefined
        ? undefined
        : JSON.parse(raw) as { providers: Record<string, { models: Record<string, { context: number; output?: number }> }> } & Record<string, unknown>;
    }
  };
}

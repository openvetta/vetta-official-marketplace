import type { Upstream } from "./upstream";

/** Where the host places the proxy config inside the service data directory. */
export const PROXY_CONFIG_PATH = "config/billion-context/billion-context.json";

type ModelWindow = { context?: number; output?: number };
type ProviderEntry = { models: Record<string, ModelWindow> };

export type ProxyConfig = {
  host: "127.0.0.1";
  autoUpdate: false;
  advisoryCheck: false;
  releaseNotesCheck: false;
  storage: { sqliteAutoDownload: false };
  providers: Record<string, ProviderEntry>;
};

/**
 * The proxy cannot discover a model's context window from a gateway whose model
 * names it does not know, so the windows the user declared are written under the
 * provider URL the traffic arrives on (`/bili/<url>` traffic keys on the bare URL).
 *
 * Switches here repeat the service environment in plugin.json on purpose: the
 * marketplace pins every byte, so nothing may update or download at runtime.
 */
export function buildProxyConfig(upstreams: readonly Upstream[]): ProxyConfig {
  const providers: Record<string, ProviderEntry> = {};
  for (const upstream of upstreams) {
    const entry = providers[upstream.baseUrl] ?? { models: {} };
    for (const model of upstream.models) {
      if (model.contextWindow === undefined && model.maxTokens === undefined) continue;
      entry.models[model.id] = {
        ...(model.contextWindow !== undefined ? { context: model.contextWindow } : {}),
        ...(model.maxTokens !== undefined ? { output: model.maxTokens } : {})
      };
    }
    providers[upstream.baseUrl] = entry;
  }
  return {
    host: "127.0.0.1",
    autoUpdate: false,
    advisoryCheck: false,
    releaseNotesCheck: false,
    storage: { sqliteAutoDownload: false },
    providers
  };
}

export function serializeProxyConfig(config: ProxyConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

import type { PluginGatewayProvider } from "../gateway-contract";

/** Where the host places the proxy config inside the service data directory. */
export const PROXY_CONFIG_PATH = "config/billion-context/billion-context.json";

type ModelWindow = { context: number; output?: number };
type ProviderEntry = { models: Record<string, ModelWindow> };

export type ProxyConfig = {
  host: "127.0.0.1";
  autoUpdate: false;
  advisoryCheck: false;
  releaseNotesCheck: false;
  storage: { sqliteAutoDownload: false };
  providers: Record<string, ProviderEntry>;
};

function sorted<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The proxy only compresses against a window it knows, and it cannot learn one
 * from a model name it has never seen. So every model Vetta can route is written
 * under the base URL its traffic arrives on (`/bili/<url>` traffic keys on the
 * bare URL, without a trailing slash), whether or not its provider is switched
 * on: flipping a switch then never has to touch this file.
 *
 * Two providers can share a base URL and a model id; the proxy cannot tell them
 * apart, so the smaller window wins and compression starts early rather than late.
 * Keys are sorted so the same providers always serialize to the same text.
 *
 * Switches here repeat the service environment in plugin.json on purpose: the
 * marketplace pins every byte, so nothing may update or download at runtime.
 */
export function buildProxyConfig(providers: readonly PluginGatewayProvider[]): ProxyConfig {
  const table: Record<string, ProviderEntry> = {};
  for (const provider of providers) {
    for (const model of provider.models) {
      const entry = (table[model.baseUrl.replace(/\/+$/u, "")] ??= { models: {} });
      const known = entry.models[model.id];
      const output = Math.min(known?.output ?? Infinity, model.maxTokens ?? Infinity);
      entry.models[model.id] = {
        context: Math.min(known?.context ?? Infinity, model.contextWindow),
        ...(Number.isFinite(output) ? { output } : {})
      };
    }
  }
  for (const entry of Object.values(table)) entry.models = sorted(entry.models);
  return {
    host: "127.0.0.1",
    autoUpdate: false,
    advisoryCheck: false,
    releaseNotesCheck: false,
    storage: { sqliteAutoDownload: false },
    providers: sorted(table)
  };
}

export function serializeProxyConfig(config: ProxyConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

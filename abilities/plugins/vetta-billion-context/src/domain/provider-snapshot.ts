import type { PluginModelDefinition } from "@vetta-org/plugin-sdk";
import type { ExternalContextProvider } from "../provider-contract";
import type { Upstream } from "./upstream";

export const PROVIDER_DISPLAY_SUFFIX = "Billion Context";

/** `<service base>/bili/<upstream base URL>`: the route Billion Context proxies for one upstream. */
export function proxiedBaseUrl(serviceBaseUrl: string, upstreamBaseUrl: string): string {
  return `${serviceBaseUrl.replace(/\/+$/u, "")}/bili/${upstreamBaseUrl}`;
}

function toModelDefinition(model: Upstream["models"][number], api: string): PluginModelDefinition {
  return {
    id: model.id,
    ...(model.name ? { name: model.name } : {}),
    api,
    ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
    ...(model.maxTokens !== undefined ? { maxTokens: model.maxTokens } : {})
  };
}

/**
 * The complete owned set. `replaceOwnedProviders` deletes by omission and hands
 * keys back masked, so every write is rebuilt from the plugin's own truth.
 */
export function buildOwnedProviders(
  upstreams: readonly Upstream[],
  keys: ReadonlyMap<string, string>,
  serviceBaseUrl: string
): Record<string, ExternalContextProvider> {
  const providers: Record<string, ExternalContextProvider> = {};
  for (const upstream of upstreams) {
    const key = keys.get(upstream.id);
    providers[upstream.id] = {
      baseUrl: proxiedBaseUrl(serviceBaseUrl, upstream.baseUrl),
      // An empty key makes the host reject the whole provider entry; a missing one only fails the request.
      ...(key ? { apiKey: key } : {}),
      api: upstream.protocol,
      displayName: `${upstream.name} · ${PROVIDER_DISPLAY_SUFFIX}`,
      contextManagement: "external",
      models: upstream.models.map((model) => toModelDefinition(model, upstream.protocol))
    };
  }
  return providers;
}

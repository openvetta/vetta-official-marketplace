import type { PluginGatewayProvider } from "../gateway-contract";

/**
 * Where a provider's requests go right now. Vetta routes a switched-on provider
 * through the proxy only while the service is ready; otherwise the request goes
 * straight to the provider and Vetta's own compaction takes over again.
 */
export type ProviderRouting = "compressing" | "direct" | "off";

export function providerRouting(provider: PluginGatewayProvider, serviceReady: boolean): ProviderRouting {
  if (!provider.gateway) return "off";
  return serviceReady ? "compressing" : "direct";
}

export function countSwitchedOn(providers: readonly PluginGatewayProvider[]): number {
  return providers.filter((provider) => provider.gateway !== undefined).length;
}

import type { PluginContext } from "@vetta-org/plugin-sdk";
import { SERVICE_ID } from "./constants";

/**
 * Vetta's provider gateway API (permission `models.gateway`): a plugin routes a
 * provider the user already configured through its own service, without adding
 * anything to the model picker. The published `@vetta-org/plugin-sdk` types
 * predate it, so this is the one place that declares it.
 */
export interface PluginGatewayModel {
  id: string;
  name: string;
  api: string;
  baseUrl: string;
  contextWindow: number;
  maxTokens?: number;
}

export interface PluginProviderGateway {
  service: string;
  /** `{baseUrl}` is replaced by the host with the model's base URL, verbatim. */
  path: string;
  contextManagement?: "external";
}

export interface PluginGatewayProvider {
  id: string;
  displayName: string;
  /** Models whose requests can be routed. */
  models: PluginGatewayModel[];
  /** Present while the user has this plugin's gateway turned on for the provider. */
  gateway?: PluginProviderGateway;
}

export interface PluginGatewayModelsApi {
  listGatewayProviders(): Promise<PluginGatewayProvider[]>;
  /** Resolves false when the user declined the host's confirmation, or when the gateway was turned off. */
  setProviderGateway(providerId: string, gateway: PluginProviderGateway | null): Promise<boolean>;
}

/**
 * What a switched-on provider gets: its requests go to `<proxy>/bili/<base URL>`,
 * and Vetta leaves context management to the proxy instead of compacting itself.
 */
export const PROXY_GATEWAY: PluginProviderGateway = {
  service: SERVICE_ID,
  path: "/bili/{baseUrl}",
  contextManagement: "external"
};

export function gatewayModels(context: PluginContext): PluginGatewayModelsApi {
  return context.models as PluginContext["models"] & PluginGatewayModelsApi;
}

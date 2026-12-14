import type { PluginModelProviderConfig } from "@vetta-org/plugin-sdk";

/**
 * Plugin API 2.19.0 lets a provider say that something outside Vetta manages the
 * context. Vetta then skips its own automatic compaction for that provider. The
 * published `@vetta-org/plugin-sdk` types predate the field, so this is the one
 * place that adds it.
 */
export type ExternalContextProvider = PluginModelProviderConfig & {
  contextManagement: "external";
};

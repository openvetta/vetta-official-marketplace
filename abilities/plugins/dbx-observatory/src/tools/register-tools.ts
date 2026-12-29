import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryApi } from "../domain/observatory-client";
import { registerBlockingTool } from "./blocking-tool";
import { registerCapacityTool } from "./capacity-tool";
import { registerOverviewTool } from "./overview-tool";
import { registerSeriesTool } from "./series-tool";
import { registerSlowQueriesTool } from "./slow-queries-tool";
import type { ObservatoryToolOptions } from "./tool-options";

/**
 * Registers the read-only DBX Observatory Agent tools.
 * The tools only call overview/series/slowQueries/capacity/blocking on the API;
 * they never call sampleNow, updateSettings or connections(refresh).
 */
export function registerObservatoryTools(
  ctx: PluginContext,
  api: ObservatoryApi,
  options: ObservatoryToolOptions = {},
): Disposable {
  if (!ctx.permissions.has("agent.tools.register") || !ctx.permissions.has("agent.toolHandler.execute")) {
    return { dispose: () => undefined };
  }

  const disposables: Disposable[] = [
    registerOverviewTool(ctx, api, options),
    registerSeriesTool(ctx, api, options),
    registerSlowQueriesTool(ctx, api, options),
    registerCapacityTool(ctx, api, options),
    registerBlockingTool(ctx, api, options),
  ];

  return {
    dispose() {
      for (const disposable of disposables) {
        disposable.dispose();
      }
    },
  };
}

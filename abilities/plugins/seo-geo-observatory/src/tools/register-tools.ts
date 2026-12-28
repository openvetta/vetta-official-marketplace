import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { registerAuditEntityDiscoverabilityTool } from "./audit-entity-discoverability-tool";
import { registerAuditSiteTool } from "./audit-site-tool";
import { registerConfigureConnectionsTool } from "./configure-connections-tool";
import { registerCrawlerRadarTool } from "./crawler-radar-tool";
import { registerGeoProbeTool } from "./geo-probe-tool";
import { registerInspectUrlTool } from "./inspect-url-tool";
import { registerManageBrandsSitesTool } from "./manage-brands-sites-tool";
import { registerManageDiscoverabilityEntitiesTool } from "./manage-discoverability-entities-tool";
import { registerManageGeoPromptsTool } from "./manage-geo-prompts-tool";
import { registerObservatoryOverviewTool } from "./observatory-overview-tool";
import { registerPushUrlsTool } from "./push-urls-tool";
import { registerRecordBaiduSnapshotTool } from "./record-baidu-snapshot-tool";
import { registerRepoCheckTool } from "./repo-check-tool";
import { registerScanDiscoverabilityTool } from "./scan-discoverability-tool";

export function registerObservatoryTools(ctx: PluginContext, store: ObservatoryStore): Disposable {
  if (!ctx.permissions.has("agent.tools.register") || !ctx.permissions.has("agent.toolHandler.execute")) {
    return { dispose: () => undefined };
  }

  const disposables: Disposable[] = [
    registerManageBrandsSitesTool(ctx, store),
    registerConfigureConnectionsTool(ctx, store),
    registerManageGeoPromptsTool(ctx, store),
    registerRecordBaiduSnapshotTool(ctx, store),
    registerAuditSiteTool(ctx, store),
    registerObservatoryOverviewTool(ctx, store),
    registerCrawlerRadarTool(ctx, store),
    registerInspectUrlTool(ctx, store),
    registerPushUrlsTool(ctx, store),
    registerGeoProbeTool(ctx, store),
    registerRepoCheckTool(ctx, store),
    registerScanDiscoverabilityTool(ctx, store),
    registerAuditEntityDiscoverabilityTool(ctx, store),
    registerManageDiscoverabilityEntitiesTool(ctx, store),
  ];

  return {
    dispose() {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

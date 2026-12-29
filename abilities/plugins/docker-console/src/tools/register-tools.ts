import type { Disposable } from "@vetta-org/plugin-sdk";
import type { ConsoleDeck } from "../console-deck";
import { createDockerDiskTool } from "./docker-disk";
import { createDockerInspectTool } from "./docker-inspect";
import { createDockerLogsTool } from "./docker-logs";
import { createDockerOperateTool } from "./docker-operate";
import { createDockerOverviewTool } from "./docker-overview";
import { registerShellGuard } from "./register-shell-guard";

/** Everything the plugin gives agents: read tools, the one operating tool, and the shell guard. */
export function registerAgentAccess(deck: ConsoleDeck): Disposable[] {
  const disposables: Disposable[] = [
    deck.ctx.agent.registerTool(createDockerOverviewTool(deck)),
    deck.ctx.agent.registerTool(createDockerInspectTool(deck)),
    deck.ctx.agent.registerTool(createDockerLogsTool(deck)),
    deck.ctx.agent.registerTool(createDockerDiskTool(deck)),
    deck.ctx.agent.registerTool(createDockerOperateTool(deck))
  ];
  try {
    disposables.push(registerShellGuard(deck));
  } catch (error) {
    // Older hosts may not expose coding-agent hooks; the tools still work.
    console.warn("[docker-console] shell guard unavailable", error);
  }
  return disposables;
}

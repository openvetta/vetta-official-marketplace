import type { Disposable } from "@vetta-org/plugin-sdk";
import { registerConnectionsTool } from "./connections-tool";
import { registerExecuteTool } from "./execute-tool";
import { registerQueryTool } from "./query-tool";
import { registerSchemaTool } from "./schema-tool";
import type { ToolContext } from "./tool-context";

export function registerTools(context: ToolContext): Disposable[] {
  return [
    registerConnectionsTool(context),
    registerSchemaTool(context),
    registerQueryTool(context),
    registerExecuteTool(context),
  ];
}

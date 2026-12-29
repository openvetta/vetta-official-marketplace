import type { Disposable } from "@vetta-org/plugin-sdk";
import { describeConnection } from "./connection-lookup";
import { DATA_NOTICE, TOOL_NAMES, TOOL_SCOPES, type ToolContext } from "./tool-context";
import { failureFrom } from "./tool-failure";

export function registerConnectionsTool({ ctx, api }: ToolContext): Disposable {
  return ctx.agent.registerTool({
    id: "dbx-connections",
    name: TOOL_NAMES.connections,
    label: "%tool.connections.label%",
    description:
      "List the database connections the user configured in the DBX client (id, name, engine, address, default database). Use it to find out which database to work with. It reads DBX's list only and does not connect to any database.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    scope_use: TOOL_SCOPES,
    timeoutMs: 90_000,
    handler: async () => {
      try {
        const { connections } = await api.connections(true);
        return JSON.stringify({ ok: true, connections: connections.map(describeConnection), notice: DATA_NOTICE });
      } catch (error) {
        return JSON.stringify(failureFrom(error));
      }
    },
  });
}

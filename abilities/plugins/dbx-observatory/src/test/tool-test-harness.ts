import { vi } from "vitest";
import type { PluginAgentToolRegistration, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryApi } from "../domain/observatory-client";
import { registerObservatoryTools } from "../tools/register-tools";
import type { ObservatoryToolOptions } from "../tools/tool-options";

export const READ_ONLY_METHODS = ["overview", "series", "slowQueries", "capacity", "blocking"] as const;
export const FORBIDDEN_METHODS = ["sampleNow", "updateSettings", "getSettings", "alerts", "connections"] as const;

export interface ToolHarness {
  registered: Map<string, PluginAgentToolRegistration<any>>;
  invoke: (name: string, input?: Record<string, unknown>) => Promise<any>;
  dispose: () => void;
}

export function createToolHarness(api: ObservatoryApi, options: ObservatoryToolOptions = {}): ToolHarness {
  const registered = new Map<string, PluginAgentToolRegistration<any>>();
  const ctx = {
    permissions: { has: () => true, require: () => undefined },
    agent: {
      registerTool: vi.fn((registration: PluginAgentToolRegistration<any>) => {
        const key = registration.name ?? registration.id;
        registered.set(key, registration);
        return {
          dispose: () => {
            registered.delete(key);
          },
        };
      }),
    },
  } as unknown as PluginContext;

  const handle = registerObservatoryTools(ctx, api, options);

  return {
    registered,
    dispose: () => handle.dispose(),
    invoke: async (name, input = {}) => {
      const tool = registered.get(name);
      if (!tool) throw new Error(`Tool ${name} is not registered`);
      return tool.handler({
        invocationId: "inv-1",
        plugin: { id: "dbx-observatory", contributionId: tool.id },
        session: { id: "s1", cwd: "/workspace", scenario: "conversation" },
        model: { provider: "test", id: "m1", api: "test", input: ["text"] },
        conversation: { messages: [], messageCount: 0 },
        runtime: { activeToolNames: [], availableToolNames: [], runIndex: 0 },
        trigger: {
          kind: "tool-call",
          timestamp: 0,
          toolCallId: "tc-1",
          toolId: tool.id,
          toolName: name,
          input,
        },
        actions: {} as any,
        host: {} as any,
      });
    },
  };
}

export function callMethods(api: { calls: ReadonlyArray<{ method: string }> }): string[] {
  return api.calls.map((call) => call.method);
}

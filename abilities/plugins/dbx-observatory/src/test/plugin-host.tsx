import type { PluginAgentToolRegistration, PluginContext, PluginToolCallSlotContribution } from "@vetta-org/plugin-sdk";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { DEFAULT_SETTINGS, ROUTES, type DbxConnection, type DbxSettings, type StatementResult } from "../../service/src/contract";
import plugin from "../index";
import { translate } from "./translation";

export const SHOP: DbxConnection = {
  id: "pg-1", name: "shop", dbType: "postgres", host: "db.invalid", port: 5432, database: "shop", groupPath: [],
};
export const ORDERS: StatementResult = {
  columns: [{ name: "id", type: "int8" }, { name: "city", type: "text" }, { name: "amount", type: "numeric" }],
  rows: [["9007199254740993", "Shanghai", "20.5"], ["9007199254740992", "Beijing", "100"], ["3", null, "7"]],
  affectedRows: 0, executionMs: 12, truncated: false, error: null,
};
export const affected = (count: number, error: string | null = null): StatementResult => ({
  columns: [], rows: [], affectedRows: count, executionMs: 3, truncated: false, error,
});

type Reply = { body: unknown; status?: number } | Error;

/** Activates the real plugin; only the host and the local service's answers are fake. */
export async function startPlugin(replies: Partial<Record<keyof typeof ROUTES, Reply>> = {}) {
  const tools = new Map<string, PluginAgentToolRegistration<any>>();
  const slots = new Map<string, PluginToolCallSlotContribution>();
  const views: Array<{ id: string; label: string; sidebar?: boolean; component: () => ReactElement }> = [];
  const requests: Array<{ route: string; body: any }> = [];
  const inserted: string[] = [];
  const notices: any[] = [];
  let settings: DbxSettings = { ...DEFAULT_SETTINGS };
  const ready = { serviceId: "dbx", phase: "ready", version: "0.2.0", installed: true, recentOutput: "" };
  const none = { dispose: () => undefined };
  const defaults: Record<string, () => unknown> = {
    connections: () => ({ connections: [SHOP], dbxMcp: { state: "ready", path: "/fixture/dbx-mcp", version: "1.2.3", lastError: null } }),
    query: () => ORDERS,
    execute: () => ({ statements: [affected(2)] }),
    explain: () => ({ fullScan: true, warnings: [], nodes: [{ operation: "Seq Scan", relation: "orders", detail: null, cost: 10, rows: 3, children: [] }] }),
    schema: () => ({ kind: "tables", tables: [{ name: "orders", type: "BASE TABLE", comment: null }] }),
    settingsGet: () => settings,
  };
  const ctx = {
    i18n: { locale: "en", t: (key: string, params?: Record<string, string | number>) => translate("en", key, params) },
    ui: {
      registerToolCallSlot: (slot: PluginToolCallSlotContribution) => { slots.set(slot.toolName, slot); return none; },
      registerWorkspaceView: (view: (typeof views)[number]) => { views.push(view); return none; },
      notify: (options: any) => { notices.push(options); return { update: () => true, close: () => { options.closed = true; } }; },
    },
    conversation: { insertText: (text: string) => inserted.push(text) },
    agent: {
      registerTool: (tool: PluginAgentToolRegistration<any>) => {
        if (tool.name !== "dbx_connections" && !slots.has(tool.name!)) throw new Error("The card must be registered before its tool");
        tools.set(tool.name!, tool);
        return none;
      },
    },
    services: {
      getStatus: async () => ready, start: async () => ready, stop: async () => ready,
      onStatusChange: () => none,
      request: async (_id: string, { method, path, body }: { method: string; path: string; body: any }) => {
        const route = Object.entries(ROUTES).find(([, item]) => item.method === method && item.path === path)![0];
        requests.push({ route, body });
        const reply = replies[route as keyof typeof ROUTES];
        if (reply instanceof Error) throw reply;
        if (route === "settingsPut" && !reply) settings = { ...settings, ...body };
        const status = reply?.status ?? 200;
        return { ok: status < 400, status, statusText: "", headers: {}, body: reply ? reply.body : route === "settingsPut" ? settings : defaults[route]!() };
      },
    },
  } as unknown as PluginContext;
  const dispose = (await plugin.activate(ctx)) as () => void;

  let calls = 0;
  /** Calls a tool the way the host does and keeps its card in step. */
  const call = (name: string, args: Record<string, unknown>) => {
    const toolCallId = `call-${++calls}`;
    const Slot = slots.get(name)!.component;
    const card = (status: "pending" | "success" | "cancelled", result?: string) => (
      <Slot toolCall={{ toolCallId, toolName: name, args, status, result }} />
    );
    const view = render(card("pending"));
    const done = Promise.resolve(tools.get(name)!.handler({ trigger: { kind: "tool-call", timestamp: 0, toolCallId, toolId: name, toolName: name, input: args } } as never)).then((result) => {
      view.rerender(card("success", result as string));
      return JSON.parse(result as string);
    });
    return { done, stop: () => view.rerender(card("cancelled")), unmount: view.unmount };
  };
  return { call, dispose, requests, sent: (route: string) => requests.filter((item) => item.route === route).map((item) => item.body), inserted, notices, views, tools, slots };
}

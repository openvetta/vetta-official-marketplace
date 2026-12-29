import type { PluginContext, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { __ActivityTabContext, __PluginI18nContext, __setPluginHostBridge } from "@vetta-org/plugin-sdk";
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import plugin from "../src/index";
import "./preview.css";

/*
 * ?view=workspace|project|card  &lang=zh|en  &mode=dark|light  &width=…  plus any page params (tab, container, section, …).
 * window.preview.tools holds the registered agent tools, window.preview.deck the live state.
 */
declare const __DEMO_CWD__: string;
const query = new URLSearchParams(location.search);
const lang = query.get("lang") ?? "zh";
document.documentElement.dataset.mode = query.get("mode") ?? "dark";
const catalog = await fetch(`/preview-locale?lang=${encodeURIComponent(lang)}`, { cache: "no-store" }).then((response) => response.json()).catch(() => ({})) as Record<string, string>;
const t = (key: string, params: Record<string, string | number> = {}): string => (catalog[key] ?? `⟦${key}⟧`).replace(/\{\{(\w+)\}\}/gu, (_match, name: string) => String(params[name] ?? ""));
const i18n = { locale: lang, t, onChange: () => ({ dispose() {} }) };

const previewSession = { id: "preview", cwd: "/", sessionPath: null, model: null, isStreaming: false } as const;

const api = async (path: string, body: unknown) => { const response = await fetch(`/api${path}`, { method: "POST", body: JSON.stringify(body) }); const value = await response.json(); if (value.error) throw new Error(value.error); return value; };
const none = { dispose() {} };
const files = new Map<string, string>();
const registry = { views: [] as any[], tabs: [] as any[], cards: [] as any[], tools: {} as Record<string, any>, hooks: [] as any[], notices: [] as unknown[], prompts: [] as string[] };
type Shown = { header: PluginWorkspaceViewHeader | null; params: Record<string, string> };
let shown: Shown = { header: null, params: Object.fromEntries([...query].filter(([key]) => !["view", "lang", "mode", "width"].includes(key))) };
let redraw: (state: Shown) => void = () => {};
// Child effects set the header before Preview itself has mounted, so the state lives out here.
const show = (update: Partial<Shown>): void => { shown = { ...shown, ...update }; redraw(shown); };

const ctx = {
  plugin: { id: "docker-console", version: "0.1.0" },
  permissions: { has: () => true, require() {} },
  i18n,
  command: {
    run: (_file: string, args: string[], options: unknown) => api("/run", { args, options }),
    spawn: async (_file: string, args: string[]) => {
      const { spawnId, pid } = await api("/spawn", { args });
      return { spawnId, pid, status: () => api("/status", { id: spawnId }), stop: () => api("/stop", { id: spawnId }), onExit: () => none };
    }
  },
  storage: { readFile: async (path: string) => files.get(path) ?? null, writeFile: async (path: string, data: string) => { files.set(path, data); } },
  ui: {
    registerWorkspaceView: (view: any) => { registry.views.push(view); return none; },
    registerActivityTab: (tab: any) => { registry.tabs.push(tab); return none; },
    registerCardRenderer: (card: any) => { registry.cards.push(card); return none; },
    openWorkspaceView: (_id: string, { params = {} } = {}) => show({ params }),
    setWorkspaceViewHeader: (_id: string, header: PluginWorkspaceViewHeader | null) => show({ header }),
    setWorkspaceViewBadge() {}, openActivityTab() {}, isSessionInView: () => true, openExternal: async (url: string) => { window.open(url); },
    notify: (notice: unknown) => { registry.notices.push(notice); console.info("notify", notice); return { update: () => true, close() {} }; }
  },
  conversation: { on: () => none, insertText: (text: string) => { registry.prompts.push(text); console.info("insertText", text); }, createSession: async () => ({}), sendPrompt: async (text: string) => { registry.prompts.push(text); console.info("sendPrompt", text); return { status: "sent" }; } },
  agent: { registerTool: (tool: any) => { registry.tools[tool.name ?? tool.id] = tool; return none; }, registerHook: (hook: any) => { registry.hooks.push(hook); return none; } },
  // A canned model: first asks for whatever tool it is offered first, then concludes.
  ai: { chat: async ({ messages, tools }: any) => { await new Promise((resolve) => setTimeout(resolve, 900)); const asked = messages.some((message: any) => message.role === "toolResult"); return { modelKey: "preview/model", text: asked ? "数据库地址 `db:5432` 不存在，worker 启动 3 秒后退出。" : "", toolCalls: !asked && tools?.length ? [{ id: "1", name: tools[0].name, arguments: {} }] : [], stopReason: !asked && tools?.length ? "toolUse" : "stop", usage: { inputTokens: 900, outputTokens: 120, totalTokens: 1020 } }; } }
} as unknown as PluginContext;

(globalThis as any).preview = registry;
// The SDK's hooks read the host through this bridge; the pages only use these parts of it.
__setPluginHostBridge({ useLocale: () => lang, useSidebarState: () => ({ collapsed: false, narrow: false, visible: true }), useActiveConversation: () => previewSession, ModelPicker: ({ emptyOption }: any) => <button type="button" className="rounded-md bg-foreground/[0.06] px-2 py-1 text-xs">{emptyOption?.label ?? "preview/model"}</button> } as never);

await (plugin as any).activate(ctx);

function Preview() {
  const [state, setState] = useState(shown);
  useEffect(() => { redraw = setState; setState(shown); }, []);
  const view = query.get("view") ?? "workspace";
  const View = registry.views[0].component;
  const Tab = registry.tabs[0].component;
  return (
    <div data-vetta-plugin-root="docker-console" className="flex h-screen bg-background text-sm text-foreground" style={{ width: query.get("width") ? `${query.get("width")}px` : "100%" }}>
      {view === "workspace" ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-11 shrink-0 items-center justify-between px-3">{state.header?.left}<span />{state.header?.right}</header>
          <main className="min-h-0 flex-1"><View pluginId="docker-console" viewId="docker" params={state.params} /></main>
        </div>
      ) : null}
      {view === "project" ? <div className="h-full" style={{ width: 360 }}><Tab /></div> : null}
      {view === "card" ? <CardPreview /> : null}
    </div>
  );
}

/** Runs one agent tool and shows its approval card: &tool=name&input={json} */
function CardPreview() {
  const toolName = query.get("tool")!;
  const args = JSON.parse(query.get("input") ?? "{}");
  const card = registry.cards[0];
  // The host resolves the pending descriptor once, before the tool runs, and keeps it while the call is open.
  const [descriptor, setDescriptor] = useState<any>(() => {
    const value = card.pendingFor?.({ toolName, args }) ?? null;
    return value ? { pending: true, value } : null;
  });
  useEffect(() => {
    const result = Promise.resolve(registry.tools[toolName].handler({ trigger: { kind: "tool-call", toolName, toolCallId: "1", toolId: toolName, timestamp: Date.now(), input: args }, session: { ...previewSession, scenario: "project" } }));
    void result.then((value: any) => {
      console.info("tool result", value);
      const settled = value?.cards?.[0] ?? null;
      // A null result means the call produced no card; never fall back to calling pendingFor again.
      setDescriptor(settled ? { pending: false, value: settled } : null);
    }, (error) => { console.info("tool error", error); setDescriptor(null); });
  }, []);
  return <div className="w-[640px] p-6">{descriptor?.value ? <card.component descriptor={descriptor.value} pending={descriptor.pending} message={{ id: "m", role: "assistant", text: "" }} /> : "…"}</div>;
}
const projectCwd = query.get("cwd") ?? __DEMO_CWD__;
createRoot(document.getElementById("root")!).render(
  <__PluginI18nContext.Provider value={{ locales: { [lang]: new Proxy(catalog, { get: (target, key: string) => target[key] ?? `⟦${key}⟧` }) }, defaultLocale: lang }}>
    <__ActivityTabContext.Provider value={{ cwd: projectCwd, active: true }}><Preview /></__ActivityTabContext.Provider>
  </__PluginI18nContext.Provider>
);

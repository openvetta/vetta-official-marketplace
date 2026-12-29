import { __ActivityTabContext, __PluginI18nContext, __setPluginHostBridge, type PluginContext, type PluginAgentToolRegistration, type PluginCodingAgentHookRegistration } from "@vetta-org/plugin-sdk";
import type { ReactElement, ReactNode } from "react";
import { vi } from "vitest";
import { ConsoleDeck } from "../console-deck";
import { createFakeDocker, type FakeContainer } from "./fake-docker";

const catalogs = import.meta.glob<Record<string, string>>("../../locales/**/*.json", { eager: true, import: "default" });
const catalogFor = (locale: string): Record<string, string> => Object.assign({}, ...Object.entries(catalogs)
  .filter(([path]) => path.endsWith(`/${locale}.json`) || path.endsWith(`.${locale}.json`)).map(([, catalog]) => catalog));
export const zh = catalogFor("zh");
export const en = catalogFor("en");

const translate = (key: string, values: Record<string, string | number> = {}): string => (zh[key] ?? key).replace(/\{\{(\w+)\}\}/gu, (_match, name: string) => String(values[name] ?? ""));

// jsdom has no layout, which the host's scrolling and popup components observe.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;

let activeSessionId: string | null = "session-1";
/** Change the conversation the bridge reports, e.g. to test cards from another session. */
export const setActiveSessionId = (id: string | null): void => { activeSessionId = id; };

__setPluginHostBridge({
  useLocale: () => "zh", useSidebarState: () => ({ collapsed: false, narrow: false, visible: true }),
  useActiveConversation: () => ({ id: activeSessionId, cwd: null, sessionPath: null, model: null, isStreaming: false }),
  ModelPicker: ({ value, onChange, emptyOption, ariaLabel }: { value: string | null; onChange: (key: string | null) => void; emptyOption?: { label: string }; ariaLabel?: string }) =>
    <button type="button" aria-label={ariaLabel} onClick={() => onChange("test/other")}>{value ?? emptyOption?.label}</button>
} as never);

/** Vetta around the plugin: Chinese interface, storage in memory, and Docker from `createFakeDocker`. */
export function createHost(containers: FakeContainer[] = [], options: { storage?: Record<string, unknown>; sessionId?: string | null } = {}) {
  activeSessionId = options.sessionId === undefined ? "session-1" : options.sessionId;
  const docker = createFakeDocker(containers);
  const files = new Map(Object.entries(options.storage ?? {}).map(([path, value]) => [path, JSON.stringify(value)]));
  const tools = new Map<string, PluginAgentToolRegistration<never>>();
  const hooks: PluginCodingAgentHookRegistration[] = [];
  const ui = {
    notify: vi.fn(() => ({ update: () => true, close() {} })), openWorkspaceView: vi.fn(), setWorkspaceViewHeader: vi.fn(), setWorkspaceViewBadge: vi.fn(),
    openExternal: vi.fn(async () => {}), openActivityTab: vi.fn(), isSessionInView: () => true,
    registerWorkspaceView: vi.fn(() => ({ dispose() {} })), registerActivityTab: vi.fn(() => ({ dispose() {} })), registerCardRenderer: vi.fn(() => ({ dispose() {} }))
  };
  const conversation = { on: () => ({ dispose() {} }), insertText: vi.fn(), createSession: vi.fn(async () => ({})), sendPrompt: vi.fn(async () => ({ status: "sent" })) };
  const ai = { chat: vi.fn(), complete: vi.fn() };
  const context = {
    plugin: { id: "docker-console", version: "0.0.0" }, permissions: { has: () => true, require() {} }, command: docker.command, ui, conversation, ai,
    storage: { readFile: async (path: string) => files.get(path) ?? null, writeFile: async (path: string, data: string) => { files.set(path, data); return { revision: "1", changedPaths: [path] }; } },
    i18n: { locale: "zh", t: translate, onChange: () => ({ dispose() {} }) },
    agent: {
      registerTool: (tool: PluginAgentToolRegistration<never>) => { const name = tool.name ?? tool.id; tools.set(name, tool); return { dispose: () => { tools.delete(name); } }; },
      registerHook: (hook: PluginCodingAgentHookRegistration) => { hooks.push(hook); return { dispose: () => { hooks.splice(hooks.indexOf(hook), 1); } }; }
    }
  } as unknown as PluginContext;
  const deck = new ConsoleDeck(context);
  return {
    docker, deck, context, ui, conversation, ai, files, tools, hooks,
    /** Load settings and the first container list without starting the polling timers. */
    ready: async () => {
      await deck.ready;
      await deck.store.refresh();
    },
    callTool: <T = Record<string, unknown>>(name: string, input: unknown, sessionId = "session-1"): Promise<T> => Promise.resolve(tools.get(name)!.handler({
      trigger: { kind: "tool-call", timestamp: Date.now(), toolCallId: "call-1", toolId: name, toolName: name, input }, session: { id: sessionId, cwd: "/work/shop", scenario: "project" }
    } as never)) as Promise<T>
  };
}
export type Host = ReturnType<typeof createHost>;

/** Wrap what a test renders, so `useTranslation` and `useActivityTab` work. */
export function HostFrame({ children, cwd = null }: { children: ReactNode; cwd?: string | null }): ReactElement {
  return (
    <__PluginI18nContext.Provider value={{ locales: { zh, en }, defaultLocale: "en" }}>
      <__ActivityTabContext.Provider value={{ cwd, active: true } as never}>{children}</__ActivityTabContext.Provider>
    </__PluginI18nContext.Provider>
  );
}

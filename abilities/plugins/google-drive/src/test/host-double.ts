import type { PluginAgentToolRegistration, PluginConnectionStatus, PluginContext, PluginNetworkRequest } from "@vetta-org/plugin-sdk";
import { vi } from "vitest";
import zh from "../../locales/zh.json";
import type { DriveFile } from "../domain/drive-client";

import manifest from "../../plugin.json";

const ALL_SCOPES = manifest.providers.oauth[0]!.scopes;
export const CLIENT = { clientId: "test.apps.googleusercontent.com", clientSecret: "not-a-real-secret" };
export const credentialsFile = (content: unknown = { installed: { client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret } }) =>
  new File([typeof content === "string" ? content : JSON.stringify(content)], "client_secret_test.json", { type: "application/json" });
const translate = (key: string, values: Record<string, string | number> = {}) =>
  ((zh as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/gu, (_match, name: string) => String(values[name] ?? ""));
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

export interface StoredFile extends DriveFile {
  content?: string;
  sheets?: Record<string, string[][]>;
}

/** Vetta's connection API with a small Google Drive behind it. */
export function createHost(options: { connected?: boolean; configured?: boolean; files?: StoredFile[] } = {}) {
  const drive = new Map((options.files ?? []).map((file) => [file.id, file]));
  const disk = new Map<string, string>();
  const requests: PluginNetworkRequest[] = [];
  let status: PluginConnectionStatus = {
    providerId: "google", label: "Google Drive", configured: options.configured ?? options.connected ?? false, connected: options.connected ?? false, needsReauth: false, account: null, scopes: options.connected ? ALL_SCOPES : [], expiresAt: null, redirectUri: null
  };
  let token = "token-1";
  let validToken = "token-1";
  let failure: { status: number; body: unknown } | undefined;
  let finish: { resolve: (scopes: readonly string[]) => void; reject: (error: Error) => void } | undefined;
  const listeners = new Set<(status: PluginConnectionStatus) => void>();
  const setStatus = (changes: Partial<PluginConnectionStatus>) => {
    status = { ...status, ...changes };
    for (const listener of listeners) listener(status);
    return status;
  };
  const answer = (code: number, body: unknown, truncated = false) => ({ ok: code < 300, status: code, statusText: "", headers: {}, body, truncated });
  const error = (code: number, reason: string, message = reason) => answer(code, { error: { code, message, errors: [{ reason }] } });
  const publicFields = ({ content: _content, sheets: _sheets, ...file }: StoredFile) => file;

  const request = vi.fn(async (input: PluginNetworkRequest) => {
    requests.push(input);
    if (input.headers?.Authorization !== `Bearer ${validToken}`) return error(401, "authError");
    if (failure) return answer(failure.status, input.responseType === "base64" ? base64(JSON.stringify(failure.body)) : input.responseType === "text" ? JSON.stringify(failure.body) : failure.body);
    const url = new URL(input.url);
    if (url.pathname === "/drive/v3/about") return answer(200, { user: { emailAddress: "me@gmail.com" } });
    if (url.pathname === "/drive/v3/files") {
      const q = url.searchParams.get("q")!;
      if (q.includes("fullText") && url.searchParams.has("orderBy")) return error(403, "forbidden", "Sorting is not supported for queries with fullText terms.");
      const term = /name contains '((?:[^'\\]|\\.)*)'/u.exec(q)?.[1]?.replace(/\\(.)/gu, "$1");
      return answer(200, { files: [...drive.values()].filter((file) => !term || `${file.name} ${file.content ?? ""}`.includes(term)).map(publicFields) });
    }
    if (url.pathname === "/upload/drive/v3/files") {
      if (input.body?.type !== "multipart") return error(400, "badContent");
      const [metadata, content] = input.body.files!;
      const meta = JSON.parse(Buffer.from(metadata!.data, "base64").toString("utf8")) as { name: string; mimeType: string };
      const file: StoredFile = { id: `created-${drive.size + 1}-xxxx`, ...meta, webViewLink: "https://docs.google.com/document/d/created", content: Buffer.from(content!.data, "base64").toString("utf8") };
      drive.set(file.id, file);
      return answer(200, publicFields(file));
    }
    const [, kind, id, action, range] = /^\/(?:drive\/v3\/(files)|v4\/(?:spreadsheets))\/([^/]+)(?:\/(export|values)(?:\/(.+))?)?$/u.exec(url.pathname) ?? [];
    const file = drive.get(id ?? "");
    if (!file) return error(404, "notFound", `File not found: ${id}.`);
    if (kind !== "files") {
      if (action !== "values") return answer(200, { sheets: Object.entries(file.sheets ?? {}).map(([title, rows]) => ({ properties: { title, sheetType: "GRID", gridProperties: { rowCount: rows.length, columnCount: rows[0]?.length ?? 0 } } })) });
      const title = /^'((?:[^']|'')+)'!/u.exec(decodeURIComponent(range!))![1]!.replace(/''/gu, "'");
      return answer(200, { values: file.sheets?.[title] });
    }
    if (action === "export" || url.searchParams.get("alt") === "media") {
      const text = action === "export" ? `${url.searchParams.get("mimeType")}|${file.content}` : file.content ?? "";
      return answer(200, input.responseType === "base64" ? base64(text) : text);
    }
    return answer(200, publicFields(file));
  });

  const tools = new Map<string, PluginAgentToolRegistration<never>>();
  const context = {
    connections: {
      getStatus: async () => status,
      setClient: vi.fn(async () => { setStatus({ configured: true }); }),
      authorize: vi.fn(() => {
        finish?.reject(new Error("Replaced by a newer authorization"));
        return new Promise<PluginConnectionStatus>((resolve, reject) => {
          finish = { reject, resolve: (scopes) => resolve(setStatus({ connected: true, needsReauth: false, scopes })) };
        });
      }),
      getAccessToken: vi.fn(async (_id: string, tokenOptions?: { forceRefresh?: boolean }) => {
        if (!status.connected) return null;
        if (tokenOptions?.forceRefresh) token = validToken;
        return token;
      }),
      disconnect: vi.fn(async () => { setStatus({ connected: false }); }),
      onDidChange: (listener: (next: PluginConnectionStatus) => void) => { listeners.add(listener); return { dispose: () => { listeners.delete(listener); } }; }
    },
    network: { request },
    fs: {
      stat: async (path: string) => (disk.has(path) ? { size: 1, modifiedAt: 0, createdAt: 0 } : null),
      writeFile: async (path: string, content: string, encoding?: string) => { disk.set(path, encoding === "base64" ? Buffer.from(content, "base64").toString("utf8") : content); }
    },
    ui: { notify: vi.fn(), openExternal: vi.fn(async () => undefined), setWorkspaceViewHeader: vi.fn() },
    i18n: { locale: "zh", t: translate },
    agent: { registerTool: (tool: PluginAgentToolRegistration<never>) => { tools.set(tool.name!, tool); return { dispose: () => tools.delete(tool.name!) }; } }
  };
  return {
    context: context as unknown as PluginContext, ui: context.ui, connections: context.connections, drive, disk, requests, tools,
    callTool: <T>(name: string, input: unknown) => Promise.resolve(tools.get(name)!.handler({ trigger: { input }, session: { id: "s", cwd: "/work", scenario: "conversation" } } as never)) as Promise<T>,
    /** The user signs in and confirms, with these permissions ticked. */
    finishInBrowser: (scopes: readonly string[] = ALL_SCOPES) => finish!.resolve(scopes),
    failInBrowser: (message: string) => finish!.reject(new Error(message)),
    expireToken: () => { validToken = "token-2"; },
    fail: (code: number, reason: string, message = reason) => { failure = { status: code, body: { error: { code, message, errors: [{ reason }] } } }; },
    setStatus
  };
}
export type Host = ReturnType<typeof createHost>;

const google = (type: string) => `application/vnd.google-apps.${type}`;
const link = (id: string) => `https://docs.google.com/document/d/${id}/edit`;
export const PLAN: StoredFile = { id: "plan-doc-0001", name: "Q3 计划", mimeType: google("document"), modifiedTime: "2026-12-29T02:00:00.000Z", webViewLink: link("plan-doc-0001"), content: "# 计划\n目标 42" };
export const BUDGET: StoredFile = { id: "budget-sheet-1", name: "预算", mimeType: google("spreadsheet"), webViewLink: link("budget-sheet-1"), sheets: { "Q1": [["项目", "金额"], ["差旅", "1,200"]], "It's Q2": [["a", "b"]] } };
export const CONTRACT: StoredFile = { id: "contract-pdf-1", name: "合同/终稿.pdf", mimeType: "application/pdf", size: "2048", webViewLink: link("contract-pdf-1"), content: "%PDF" };

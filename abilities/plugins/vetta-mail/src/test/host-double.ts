import type { PluginAgentToolRegistration, PluginContext, PluginServiceRequest } from "@vetta-org/plugin-sdk";
import { vi } from "vitest";
import type { MailAccountConfig, MailMessage, MailSummary, MailUpdates, OutgoingMail } from "../../service/src/contract";
import zh from "../../locales/zh.json";

export const PASSWORD = "abcdefghijklmnop";

export function mail(id: string, changes: Partial<MailMessage> = {}): MailMessage {
  return {
    id, accountId: "", folder: "INBOX", from: [{ name: "王客户", address: "wang@client.example" }], to: [{ address: "me@gmail.com" }], cc: [], replyTo: [],
    subject: "报价确认", date: "2026-12-29T02:00:00.000Z", unread: true, hasAttachments: false, messageId: `<${id}@client.example>`, references: [],
    text: "请确认 42 万的报价。", textTruncated: false, html: null, attachments: [], ...changes
  };
}

const translate = (key: string, values: Record<string, string | number> = {}) =>
  ((zh as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/gu, (_match, name: string) => String(values[name] ?? ""));

/**
 * A host that keeps storage and secrets the way Vetta does, with a mail service behind it that
 * accepts one password and follows the wire contract.
 */
export function createHost(options: { storage?: Record<string, string>; secrets?: Record<string, string> } = {}) {
  const storage = new Map(Object.entries(options.storage ?? {}));
  const secrets = new Map(Object.entries(options.secrets ?? {}));
  let running = false;
  let session = "s1";
  let cursor = 0;
  let revision = 0;
  let accounts: MailAccountConfig[] = [];
  let sendFailure: { code: string; message: string } | undefined;
  let holdSend: Promise<void> | undefined;
  const inbox: MailMessage[] = [];
  const sent: Array<{ accountId: string; mail: OutgoingMail }> = [];
  const events: MailUpdates["events"] = [];
  const readers = new Set<() => void>();
  const wake = () => { for (const reader of [...readers]) reader(); };
  const ok = (body: unknown) => ({ ok: true, status: 200, statusText: "", headers: {}, body });
  const fail = (status: number, code: string, message: string) => ({ ok: false, status, statusText: "", headers: {}, body: { error: { code, message } } });
  const updates = (after?: number): MailUpdates => ({
    session, cursor, revision, events: after === undefined ? [] : events.filter((event) => event.seq > after),
    accounts: accounts.map(({ id }) => ({ accountId: id, state: "connected" }))
  });

  const request = vi.fn(async (_service: string, { method = "GET", path, body, credentialId }: PluginServiceRequest) => {
    if (!running) throw new Error("Service is not ready");
    if (credentialId !== "access") return fail(401, "invalid_request", "Unauthorized");
    const url = new URL(path, "http://service");
    const input = structuredClone(body) as never;
    switch (`${method} ${url.pathname}`) {
      case "PUT /accounts": accounts = (input as { accounts: MailAccountConfig[] }).accounts; revision += 1; wake(); return ok({ ok: true });
      case "POST /test": {
        const good = (input as MailAccountConfig).password === PASSWORD;
        const result = good ? { ok: true } : { ok: false, error: { code: "auth_failed", message: "535 Bad credentials" } };
        return ok({ imap: result, smtp: result });
      }
      case "GET /updates": {
        const after = url.searchParams.get("after");
        if (after !== null && Number(after) >= cursor && Number(url.searchParams.get("revision")) === revision) await new Promise<void>((resolve) => readers.add(function reader() { readers.delete(reader); resolve(); }));
        if (!running) throw new Error("socket hang up");
        return ok(updates(after === null ? undefined : Number(after)));
      }
      case "POST /search": {
        const { accountId } = input as { accountId: string };
        if (!accounts.some((account) => account.id === accountId)) return fail(404, "not_found", "This mail account is not connected.");
        const messages = inbox.map((message): MailSummary => ({ ...message, accountId }));
        return ok({ folder: "INBOX", total: messages.length, messages });
      }
      case "POST /message": {
        const message = inbox.find(({ id }) => id === (input as { id: string }).id);
        return message ? ok({ ...message, accountId: accounts[0]!.id }) : fail(404, "not_found", "gone");
      }
      case "POST /send":
        await holdSend;
        if (sendFailure) return fail(422, sendFailure.code, sendFailure.message);
        sent.push(input as { accountId: string; mail: OutgoingMail });
        return ok({ messageId: "<sent@x>", accepted: (input as { mail: OutgoingMail }).mail.to, rejected: [] });
      default: return fail(404, "not_found", path);
    }
  });
  const status = () => ({ serviceId: "mail", phase: running ? "ready" as const : "stopped" as const, version: "0.1.0", installed: true, recentOutput: "" });
  const tools = new Map<string, PluginAgentToolRegistration<never>>();
  const context = {
    storage: {
      readFile: async (path: string) => storage.get(path) ?? null,
      writeFile: async (path: string, data: string) => { storage.set(path, data); return { revision: "1", changedPaths: [path] }; }
    },
    secrets: {
      get: async (key: string) => secrets.get(key),
      set: async (key: string, value: string) => { secrets.set(key, value); },
      delete: async (key: string) => { secrets.delete(key); }
    },
    services: {
      getStatus: async () => status(),
      start: vi.fn(async () => { running = true; return status(); }),
      stop: vi.fn(async () => { running = false; accounts = []; wake(); return status(); }),
      request
    },
    ui: { notify: vi.fn(), openExternal: vi.fn(async () => undefined), openWorkspaceView: vi.fn(), setWorkspaceViewBadge: vi.fn(), setWorkspaceViewHeader: vi.fn() },
    i18n: { locale: "zh", t: translate },
    agent: { registerTool: (tool: PluginAgentToolRegistration<never>) => { tools.set(tool.name ?? tool.id, tool); return { dispose: () => tools.delete(tool.name ?? tool.id) }; } }
  };
  return {
    context: context as unknown as PluginContext, ui: context.ui, services: context.services, storage, secrets, inbox, sent, tools,
    callTool: <T>(name: string, input: unknown) => Promise.resolve(tools.get(name)!.handler({ trigger: { input } } as never)) as Promise<T>,
    serviceAccounts: () => accounts,
    failSending: (failure: typeof sendFailure) => { sendFailure = failure; },
    pauseSending: () => { let release = () => {}; holdSend = new Promise((resolve) => { release = resolve; }); return () => { holdSend = undefined; release(); }; },
    receive: (message: MailMessage) => {
      inbox.unshift(message);
      cursor += 1;
      events.push({ seq: cursor, accountId: accounts[0]!.id, messages: [{ ...message, accountId: accounts[0]!.id }] });
      wake();
    },
    crash: () => { running = false; accounts = []; session = "s2"; cursor = 0; revision = 0; events.length = 0; wake(); }
  };
}
export type Host = ReturnType<typeof createHost>;

export const ACCOUNT = {
  id: "acc-1", email: "me@gmail.com", username: "me@gmail.com", notify: true,
  imap: { host: "imap.gmail.com", port: 993, secure: true }, smtp: { host: "smtp.gmail.com", port: 465, secure: true }
};
export const CONNECTED = { storage: { "accounts.json": JSON.stringify([ACCOUNT]) }, secrets: { "password.acc-1": PASSWORD } };

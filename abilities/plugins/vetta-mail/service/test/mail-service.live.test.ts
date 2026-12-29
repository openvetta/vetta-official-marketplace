// Runs the built bundle against a real IMAP/SMTP server (GreenMail). See README, "Testing the mail service".
import { type ChildProcess, spawn } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import nodemailer, { type SendMailOptions } from "nodemailer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MailAccountConfig, MailConnectionTest, MailFailure, MailMessage, MailSearchResult, MailSendResult, MailUpdates } from "../src/contract";

const TOKEN = "test-token";
const PORT = 43127;
const available = await new Promise<boolean>((resolve) => {
  const socket = connect(3993, "127.0.0.1", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});

const me: MailAccountConfig = {
  id: "acc-me", email: "me@example.com", displayName: "Me", username: "me@example.com", password: "app-pass",
  imap: { host: "127.0.0.1", port: 3993, secure: true }, smtp: { host: "127.0.0.1", port: 3465, secure: true }
};
const friend: MailAccountConfig = { ...me, id: "acc-friend", email: "friend@example.com", displayName: "Friend", username: "friend@example.com", password: "pw2" };

let service: ChildProcess;
let output = "";

async function call<T>(method: string, path: string, body?: unknown, token = TOKEN): Promise<{ status: number; body: T }> {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method, headers: { Authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, body: (await response.json()) as T };
}

const deliver = (mail: SendMailOptions) =>
  nodemailer.createTransport({ host: "127.0.0.1", port: 3025, secure: false, ignoreTLS: true }).sendMail({ from: "Boss <boss@corp.example>", to: "me@example.com", ...mail });

async function until<T>(read: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out. Service output: ${output}`);
}

const connected = (id: string) => until(async () => {
  const { body } = await call<MailUpdates>("GET", "/updates");
  return body.accounts.find((account) => account.accountId === id)?.state === "connected" ? body : undefined;
});

describe.skipIf(!available)("mail service against a real server", () => {
  beforeAll(async () => {
    service = spawn(process.execPath, [fileURLToPath(new URL("../mail-service.cjs", import.meta.url))], {
      env: { PATH: process.env.PATH, VETTA_SERVICE_PORT: String(PORT), VETTA_MAIL_TOKEN: TOKEN, VETTA_MAIL_TEST_INSECURE: "1" }
    });
    service.stdout?.on("data", (chunk) => { output += chunk; });
    service.stderr?.on("data", (chunk) => { output += chunk; });
    await until(async () => call("GET", "/health").then(({ status }) => (status === 200 ? true : undefined), () => undefined));
  });
  afterAll(() => { service.kill(); });

  it("refuses callers without the token", async () => {
    expect((await call("GET", "/health", undefined, "wrong")).status).toBe(401);
    expect((await call("POST", "/send", {}, "")).status).toBe(401);
  });

  it("tells a wrong password from a server that cannot be reached", async () => {
    expect((await call<MailConnectionTest>("POST", "/test", me)).body).toEqual({ imap: { ok: true }, smtp: { ok: true } });
    const wrong = (await call<MailConnectionTest>("POST", "/test", { ...me, password: "nope-secret" })).body;
    expect(wrong.imap).toMatchObject({ ok: false, error: { code: "auth_failed" } });
    expect(wrong.smtp).toMatchObject({ ok: false, error: { code: "auth_failed" } });
    expect(JSON.stringify(wrong)).not.toContain("nope-secret");
    const closed = { host: "127.0.0.1", port: 9, secure: true };
    expect((await call<MailConnectionTest>("POST", "/test", { ...me, imap: closed, smtp: closed })).body).toMatchObject({
      imap: { ok: false, error: { code: "unreachable" } }, smtp: { ok: false, error: { code: "unreachable" } }
    });
  });

  it("announces only mail that arrives after connecting, once, without marking it read", async () => {
    await deliver({ subject: "Before connecting", text: "old" });
    await call("PUT", "/accounts", { accounts: [me] });
    const start = await connected(me.id);
    expect(start.cursor).toBe(0);

    const waiting = call<MailUpdates>("GET", `/updates?after=${start.cursor}&revision=${start.revision}&wait=20000`);
    const sentAt = Date.now();
    await deliver({ subject: "季度报价 Q3", text: "请看一下 42 万的报价。", attachments: [{ filename: "报价.pdf", content: "pdf" }] });
    const { body } = await waiting;
    expect(Date.now() - sentAt).toBeLessThan(5_000);
    expect(body.events.flatMap((event) => event.messages.map((message) => message.subject))).toEqual(["季度报价 Q3"]);
    expect(body.events[0]!.messages[0]).toMatchObject({ unread: true, hasAttachments: true, from: [{ name: "Boss", address: "boss@corp.example" }] });

    const read = (await call<MailMessage>("POST", "/message", { id: body.events[0]!.messages[0]!.id })).body;
    expect(read.text).toBe("请看一下 42 万的报价。");
    expect(read.attachments).toEqual([{ filename: "报价.pdf", contentType: "application/pdf", size: 3 }]);
    const again = (await call<MailSearchResult>("POST", "/search", { accountId: me.id, subject: "Q3" })).body;
    expect(again.messages[0]).toMatchObject({ unread: true });
  });

  it("finds mail by sender and text, newest first, within the limit", async () => {
    await deliver({ from: "Shop <news@shop.example>", subject: "Sale", html: "<style>p{color:red}</style><p>Big <b>sale</b> today</p><script>alert(1)</script>" });
    const all = (await call<MailSearchResult>("POST", "/search", { accountId: me.id, limit: 2 })).body;
    expect(all.total).toBe(3);
    expect(all.messages.map((message) => message.subject)).toEqual(["Sale", "季度报价 Q3"]);
    const shop = (await call<MailSearchResult>("POST", "/search", { accountId: me.id, from: "news@shop.example" })).body;
    expect(shop.messages).toHaveLength(1);
    const text = (await call<MailMessage>("POST", "/message", { id: shop.messages[0]!.id })).body.text;
    expect(text).toContain("Big sale today");
    expect(text).not.toMatch(/alert|color/u);
    const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    await deliver({ from: "logo@shop.example", subject: "Logo", html: '<img src="cid:logo@shop"><img src="cid:missing">', attachments: [{ filename: "logo.png", content: pixel, encoding: "base64", cid: "logo@shop", contentDisposition: "inline" }] });
    const logo = (await call<MailSearchResult>("POST", "/search", { accountId: me.id, from: "logo@shop.example" })).body;
    const { html } = (await call<MailMessage>("POST", "/message", { id: logo.messages[0]!.id })).body;
    expect(html).toContain(`<img src="data:image/png;base64,${pixel}"><img src="cid:missing">`);
    expect((await call<MailSearchResult>("POST", "/search", { accountId: me.id, query: "nothing-has-this" })).body).toEqual({ folder: "INBOX", total: 0, messages: [] });
  });

  it("rejects bad ids, dates and unknown accounts with a code the plugin can explain", async () => {
    type Failed = { error: MailFailure };
    expect((await call<Failed>("POST", "/message", { id: "garbage" })).body.error.code).toBe("invalid_request");
    expect((await call<Failed>("POST", "/search", { accountId: me.id, since: "someday" })).body.error.code).toBe("invalid_request");
    expect((await call<Failed>("POST", "/search", { accountId: "ghost" })).body.error.code).toBe("not_found");
    expect((await call<Failed>("POST", "/send", { accountId: me.id, mail: { to: [], subject: "x", text: "y" } })).body.error.code).toBe("invalid_request");
  });

  it("sends a reply that stays in the conversation and announces it to the other account", async () => {
    await call("PUT", "/accounts", { accounts: [me, friend] });
    const start = await connected(friend.id);
    const waiting = call<MailUpdates>("GET", `/updates?after=${start.cursor}&revision=${start.revision}&wait=20000`);
    const sent = (await call<MailSendResult>("POST", "/send", {
      accountId: me.id, mail: { to: ["friend@example.com"], subject: "Re: 周五", text: "周五可以。", inReplyTo: "<original@example.com>", references: ["<original@example.com>"] }
    })).body;
    expect(sent.accepted).toEqual(["friend@example.com"]);
    const arrived = (await waiting).body.events[0]!;
    expect(arrived.accountId).toBe(friend.id);
    const received = (await call<MailMessage>("POST", "/message", { id: arrived.messages[0]!.id })).body;
    expect(received).toMatchObject({ subject: "Re: 周五", text: "周五可以。", from: [{ name: "Me", address: "me@example.com" }], references: ["<original@example.com>"] });
  });

  it("stops at a refused password and recovers when it is corrected", async () => {
    await call("PUT", "/accounts", { accounts: [{ ...friend, password: "old" }] });
    const failed = await until(async () => {
      const { body } = await call<MailUpdates>("GET", "/updates");
      return body.accounts[0]?.state === "error" ? body.accounts[0] : undefined;
    });
    expect(failed.error?.code).toBe("auth_failed");
    await call("PUT", "/accounts", { accounts: [friend] });
    await connected(friend.id);
    expect(output).toBe("");
  });
});

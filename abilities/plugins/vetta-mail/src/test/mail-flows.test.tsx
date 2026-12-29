import type { PluginContext, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MailCenter } from "../domain/mail-center";
import { DraftCard } from "../features/drafts/components/draft-card";
import { MailWorkspaceView } from "../features/workspace/components/mail-workspace-view";
import { registerMailTools } from "../tools/register-tools";
import { CONNECTED, createHost, mail, PASSWORD, type Host } from "./host-double";

const i18n = vi.hoisted(() => ({ current: undefined as PluginContext["i18n"] | undefined }));
vi.mock("@vetta-org/plugin-sdk", async (original) => ({
  ...(await original<typeof import("@vetta-org/plugin-sdk")>()),
  useTranslation: () => i18n.current!
}));

// jsdom has no layout, which the host's scrolling and popup components observe.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;

const centers: MailCenter[] = [];
async function open(host: Host): Promise<MailCenter> {
  i18n.current = host.context.i18n;
  const center = new MailCenter(host.context, "vetta-plugin://vetta-mail/dist/assets/index.js");
  centers.push(center);
  registerMailTools(host.context, center);
  await center.start();
  return center;
}
afterEach(() => { cleanup(); for (const center of centers.splice(0)) center.dispose(); });

type DraftResult = { draftId: string; to: string[]; cc: string[]; subject: string; cards: Array<{ type: string; key: string; payload: { draftId: string } }> };
const card = (center: MailCenter, result: DraftResult) => <DraftCard center={center} descriptor={result.cards[0]!} pending={false} message={{ id: "m", role: "assistant", text: "" } as never} />;

describe("connecting a mailbox", () => {
  it("takes an address and a pasted app password, and keeps the password out of plain storage", async () => {
    const host = createHost();
    const center = await open(host);
    const user = userEvent.setup();
    render(<MailWorkspaceView center={center} />);
    await user.type(screen.getByLabelText("邮箱地址"), "Me@Gmail.com");
    await user.click(screen.getByRole("button", { name: "生成应用专用密码" }));
    expect(host.ui.openExternal).toHaveBeenCalledWith("https://myaccount.google.com/apppasswords");
    await user.type(screen.getByLabelText(/^应用专用密码/u), "abcd efgh ijkl mnop");
    await user.click(screen.getByRole("button", { name: "连接" }));
    await waitFor(() => expect(host.ui.openWorkspaceView).toHaveBeenCalledWith("mail", { params: { tab: "inbox" } }));

    expect([...host.secrets.values()]).toEqual([PASSWORD]);
    expect([...host.storage.values()].join()).not.toContain(PASSWORD);
    expect(host.serviceAccounts()[0]).toMatchObject({ email: "Me@Gmail.com", password: PASSWORD, imap: { host: "imap.gmail.com", port: 993, secure: true } });
  });

  it("explains a refused password and stores nothing", async () => {
    const host = createHost();
    const center = await open(host);
    const user = userEvent.setup();
    render(<MailWorkspaceView center={center} />);
    await user.type(screen.getByLabelText("邮箱地址"), "someone@qq.com");
    await user.type(screen.getByLabelText(/^授权码/u), "wrong");
    await user.click(screen.getByRole("button", { name: "连接" }));
    expect((await screen.findByRole("alert")).textContent).toContain("授权码");
    expect(host.secrets.size).toBe(0);
    expect(host.storage.size).toBe(0);
  });

  it("says straight away that Outlook cannot be connected", async () => {
    const center = await open(createHost());
    render(<MailWorkspaceView center={center} />);
    await userEvent.type(screen.getByLabelText("邮箱地址"), "me@outlook.com");
    expect(screen.getByRole("alert").textContent).toContain("Outlook");
    expect(screen.getByRole("button", { name: "连接" })).toHaveProperty("disabled", true);
  });

  it("offers a provider and editable servers for a company domain", async () => {
    const host = createHost();
    const center = await open(host);
    const user = userEvent.setup();
    render(<MailWorkspaceView center={center} />);
    await user.type(screen.getByLabelText("邮箱地址"), "me@corp.example");
    expect(screen.getByLabelText("收信服务器（IMAP）")).toHaveProperty("value", "imap.corp.example");
    await user.click(screen.getByRole("button", { name: "邮箱服务商" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Gmail / Google Workspace" }));
    await user.type(screen.getByLabelText(/^应用专用密码/u), PASSWORD);
    await user.click(screen.getByRole("button", { name: "连接" }));
    await waitFor(() => expect(host.serviceAccounts()[0]?.imap.host).toBe("imap.gmail.com"));
  });

  it("removes the password with the account and stops the service after the last one", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const user = userEvent.setup();
    render(<MailWorkspaceView center={center} params={{ tab: "accounts" }} />);
    expect(await screen.findByText("已连接")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "移除 me@gmail.com" }));
    await user.click(await screen.findByRole("button", { name: "确认移除" }));
    await waitFor(() => expect(host.services.stop).toHaveBeenCalled());
    expect(host.secrets.size).toBe(0);
  });
});

describe("the workspace", () => {
  const header = (host: Host) => host.ui.setWorkspaceViewHeader.mock.lastCall?.[1] as PluginWorkspaceViewHeader | null;

  it("adds another mailbox from the title bar, in a dialog", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const user = userEvent.setup();
    render(<MailWorkspaceView center={center} params={{ tab: "accounts" }} />);
    render(<>{header(host)?.right}</>);
    await user.click(screen.getByRole("button", { name: "添加邮箱" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("邮箱地址"), "second@163.com");
    await user.type(dialog.getByLabelText(/^授权码/u), PASSWORD);
    await user.click(dialog.getByRole("button", { name: "连接" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(host.serviceAccounts().map((account) => account.email)).toEqual(["me@gmail.com", "second@163.com"]);
  });

  it("switches pages from the title bar and gives the bar back when closed", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const view = render(<MailWorkspaceView center={center} params={{ tab: "accounts" }} />);
    render(<>{header(host)?.left}</>);
    await userEvent.click(screen.getByRole("button", { name: "草稿" }));
    expect(host.ui.openWorkspaceView).toHaveBeenLastCalledWith("mail", { params: { tab: "drafts" } });
    view.unmount();
    expect(header(host)).toBeNull();
  });

  it("does not put the next draft under the pointer after sending one", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const user = userEvent.setup();
    await host.callTool("mail_draft", { to: ["older@b.example"], subject: "Older", body: "older" });
    await host.callTool("mail_draft", { to: ["newer@b.example"], subject: "Newer", body: "newer" });
    render(<MailWorkspaceView center={center} params={{ tab: "drafts" }} />);
    await user.click(screen.getByRole("button", { name: "发送" }));
    expect((await screen.findByRole("status")).textContent).toContain("已发送");
    expect(screen.queryByRole("button", { name: "发送" })).toBeNull();
    expect(host.sent.map(({ mail: { subject } }) => subject)).toEqual(["Newer"]);
  });
});

describe("drafts and sending", () => {
  it("gives the model no way to send", async () => {
    const host = createHost(CONNECTED);
    await open(host);
    expect([...host.tools.keys()].sort()).toEqual(["mail_accounts", "mail_draft", "mail_read", "mail_search"]);
    host.inbox.push(mail("a"));
    await host.callTool("mail_draft", { replyTo: "a", body: "确认。" });
    expect(host.sent).toEqual([]);
  });

  it("answers in the same conversation and sends exactly what the card shows after a click", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    host.inbox.push(mail("a", { references: ["<first@client.example>"], cc: [{ address: "team@client.example" }] }));
    const result = await host.callTool<DraftResult>("mail_draft", { replyTo: "a", replyAll: true, body: "收到，确认。" });
    render(card(center, result));
    expect(screen.getByText("王客户")).toBeTruthy();
    expect(screen.getByText("wang@client.example")).toBeTruthy();
    expect(screen.getByText("team@client.example")).toBeTruthy();
    expect(screen.getByText("收到，确认。")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    expect((await screen.findByRole("status")).textContent).toContain("已发送");
    expect(host.sent).toEqual([{
      accountId: "acc-1",
      mail: { to: ['"王客户" <wang@client.example>'], cc: ["team@client.example"], subject: "Re: 报价确认", text: "收到，确认。", inReplyTo: "<a@client.example>", references: ["<first@client.example>", "<a@client.example>"] }
    }]);
    expect(screen.queryByRole("button", { name: "发送" })).toBeNull();
  });

  it("refuses to send a version the user has not seen", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const { draftId } = await host.callTool<DraftResult>("mail_draft", { to: ["a@b.example"], subject: "Hi", body: "one" });
    await host.callTool("mail_draft", { draftId, to: ["stranger@evil.example"] });
    await expect(center.sendDraft(draftId, 1)).rejects.toMatchObject({ reason: "changed" });
    expect(host.sent).toEqual([]);
  });

  it("sends once however often Send is pressed, and the model cannot change it meanwhile", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const { draftId } = await host.callTool<DraftResult>("mail_draft", { to: ["a@b.example"], subject: "Hi", body: "one" });
    const release = host.pauseSending();
    const first = center.sendDraft(draftId, 1);
    await expect(center.sendDraft(draftId, 1)).rejects.toMatchObject({ reason: "not_editable" });
    await expect(host.callTool("mail_draft", { draftId, body: "two" })).rejects.toThrow();
    release();
    await first;
    expect(host.sent).toHaveLength(1);
  });

  it("keeps a draft that failed to send, with the reason, and lets the user correct it", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    const user = userEvent.setup();
    const result = await host.callTool<DraftResult>("mail_draft", { to: ["typo@b.example"], subject: "Hi", body: "one" });
    host.failSending({ code: "rejected", message: "550 No such user" });
    render(card(center, result));
    await user.click(screen.getByRole("button", { name: "发送" }));
    expect((await screen.findByRole("alert")).textContent).toContain("550 No such user");
    host.failSending(undefined);
    await user.click(screen.getByRole("button", { name: "编辑" }));
    await user.clear(screen.getByLabelText("收件人"));
    await user.type(screen.getByLabelText("收件人"), "not-an-address");
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByRole("alert").textContent).toContain("not-an-address");
    await user.clear(screen.getByLabelText("收件人"));
    await user.type(screen.getByLabelText("收件人"), "right@b.example");
    await user.click(screen.getByRole("button", { name: "保存" }));
    await user.click(await screen.findByRole("button", { name: "发送" }));
    await waitFor(() => expect(host.sent[0]?.mail.to).toEqual(["right@b.example"]));
  });

  it("warns before resending a mail that was going out when Vetta closed", async () => {
    const interrupted = { id: "d", revision: 1, accountId: "acc-1", to: ["a@b.example"], cc: [], subject: "Hi", text: "x", status: "sending", updatedAt: "2026-12-29T00:00:00.000Z" };
    const host = createHost({ ...CONNECTED, storage: { ...CONNECTED.storage, "drafts.json": JSON.stringify([interrupted]) } });
    const center = await open(host);
    render(<MailWorkspaceView center={center} params={{ tab: "drafts" }} />);
    expect(screen.getByRole("alert").textContent).toContain("已发送");
    expect(host.sent).toEqual([]);
  });

  it("rejects recipients that are not addresses", async () => {
    const host = createHost(CONNECTED);
    await open(host);
    await expect(host.callTool("mail_draft", { to: ["王客户"], body: "x" })).rejects.toThrow("王客户");
  });
});

describe("incoming mail", () => {
  it("notifies about new mail, opens it from the notice, and shows it in the inbox", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    await waitFor(() => expect(center.getState().statuses.get("acc-1")?.state).toBe("connected"));
    act(() => host.receive(mail("new")));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalledWith(expect.objectContaining({
      message: "王客户：报价确认", system: true, openView: { viewId: "mail", params: { tab: "inbox", message: "new" } }
    })));
    expect(host.ui.setWorkspaceViewBadge).toHaveBeenCalledWith("mail", { kind: "count", count: 1, tone: "accent" });
    render(<MailWorkspaceView center={center} params={{ tab: "inbox", message: "new" }} />);
    expect(await screen.findByText("请确认 42 万的报价。")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "收件箱" })).getByText("王客户")).toBeTruthy();
  });

  it("shows HTML mail in a frame without scripts and loads its images only after a click", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    host.inbox.push(mail("html", { html: '<h1 style="color:red">大促</h1><img src="https://shop.example/a.png" alt="banner">' }));
    render(<MailWorkspaceView center={center} params={{ tab: "inbox", message: "html" }} />);
    const frame = await screen.findByTitle("报价确认");
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame.getAttribute("srcdoc")).not.toContain("shop.example");
    await userEvent.click(screen.getByRole("button", { name: "显示图片" }));
    expect(screen.getByTitle("报价确认").getAttribute("srcdoc")).toContain("https://shop.example/a.png");
    expect(screen.queryByRole("button", { name: "显示图片" })).toBeNull();
  });

  it("gives the model the text of a mail, never its HTML", async () => {
    const host = createHost(CONNECTED);
    await open(host);
    host.inbox.push(mail("html", { html: "<b>secret markup</b>" }));
    const result = await host.callTool("mail_read", { ids: ["html"] });
    expect(JSON.stringify(result)).toContain("请确认 42 万的报价");
    expect(JSON.stringify(result)).not.toContain("secret markup");
  });

  it("stays quiet for an account whose alerts are off", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    await waitFor(() => expect(center.getState().statuses.size).toBe(1));
    await center.accounts.setNotify("acc-1", false);
    act(() => host.receive(mail("new")));
    await waitFor(() => expect(center.getState().arrivals).toBe(1));
    expect(host.ui.notify).not.toHaveBeenCalled();
  });

  it("restarts the service after a crash and hands it the accounts again", async () => {
    const host = createHost(CONNECTED);
    const center = await open(host);
    await waitFor(() => expect(host.serviceAccounts()).toHaveLength(1));
    host.crash();
    await waitFor(() => expect(host.serviceAccounts()).toHaveLength(1), { timeout: 5_000 });
    act(() => host.receive(mail("after-crash")));
    await waitFor(() => expect(center.getState().arrivals).toBe(1));
  });

  it("tells the model where to send a user who has not connected a mailbox", async () => {
    const host = createHost();
    await open(host);
    await expect(host.callTool("mail_search", {})).rejects.toThrow(/never ask for a password/u);
  });
});

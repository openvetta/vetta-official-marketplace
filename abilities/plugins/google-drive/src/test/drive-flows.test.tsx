import type { PluginContext, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../../plugin.json";
import { DriveCenter } from "../domain/drive-center";
import { DriveWorkspaceView } from "../features/workspace/components/drive-workspace-view";
import { registerDriveTools } from "../tools/register-tools";
import { BUDGET, CLIENT, CONTRACT, createHost, credentialsFile, PLAN, type Host } from "./host-double";

const i18n = vi.hoisted(() => ({ current: undefined as PluginContext["i18n"] | undefined }));
vi.mock("@vetta-org/plugin-sdk", async (original) => ({ ...(await original<typeof import("@vetta-org/plugin-sdk")>()), useTranslation: () => i18n.current! }));
// jsdom has files but not this way of reading them, which every Electron version has.
File.prototype.text ??= function text(this: File) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(this);
  });
};
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

async function open(host: Host): Promise<DriveCenter> {
  i18n.current = host.context.i18n;
  const center = new DriveCenter(host.context);
  registerDriveTools(host.context, center);
  await center.start();
  return center;
}
afterEach(cleanup);
const header = (host: Host) => host.ui.setWorkspaceViewHeader.mock.lastCall?.[1] as PluginWorkspaceViewHeader | null;
const choose = (file: File) => userEvent.upload(screen.getByLabelText("选择 JSON 文件", { selector: "input" }), file);
const SIGN_IN = { name: "用 Google 登录" };

describe("connecting", () => {
  it("asks for viewing files and creating new ones, and ships no credentials", () => {
    const [provider] = manifest.providers.oauth;
    expect(provider!.scopes).toEqual(["https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/drive.file"]);
    expect(provider!.extraParams).toEqual({ access_type: "offline", prompt: "consent" });
    expect(JSON.stringify(manifest)).not.toMatch(/client_?(?:id|secret)/iu);
  });

  it("takes the user's credentials file, then signs in and lists the files", async () => {
    const host = createHost({ files: [PLAN, BUDGET] });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    expect(screen.getByRole("button", SIGN_IN)).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("button", { name: "打开 Google 页面" }));
    expect(host.ui.openExternal).toHaveBeenCalledWith(expect.stringMatching(/auth\/overview\/personal\?.*clientType=desktop/u));
    await choose(credentialsFile());
    expect(host.connections.setClient).toHaveBeenCalledWith("google", CLIENT);
    expect(document.body.textContent).not.toContain(CLIENT.clientSecret);
    await userEvent.click(await screen.findByRole("button", SIGN_IN));
    expect(screen.getByRole("status").textContent).toContain("浏览器");
    act(() => host.finishInBrowser());
    expect(await screen.findByText("Q3 计划")).toBeTruthy();
    render(<>{header(host)?.right}</>);
    expect(await screen.findByText("me@gmail.com")).toBeTruthy();
    await userEvent.click(screen.getByText("Q3 计划"));
    expect(host.ui.openExternal).toHaveBeenLastCalledWith(PLAN.webViewLink);
  });

  it.each([
    ["a file that is not JSON", "hello", "client_secret"],
    ["JSON of something else", { name: "package" }, "client_secret"],
    ["credentials for a website", { web: { client_id: CLIENT.clientId, client_secret: "x" } }, "桌面应用"],
    ["a service account key", { type: "service_account", private_key: "x" }, "桌面应用"]
  ])("explains %s and keeps nothing", async (_name, content, words) => {
    const host = createHost();
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await choose(credentialsFile(content));
    expect((await screen.findByRole("alert")).textContent).toContain(words);
    expect(host.connections.setClient).not.toHaveBeenCalled();
  });

  it("goes straight to signing in when the credentials are already saved, and lets them be replaced", async () => {
    const host = createHost({ configured: true });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    expect(screen.getByRole("button", SIGN_IN)).toHaveProperty("disabled", false);
    expect(screen.queryByRole("button", { name: "打开 Google 页面" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "更换" }));
    await choose(credentialsFile());
    expect(host.connections.setClient).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: "更换" })).toBeTruthy();
  });

  it("says when the permission to view files was not ticked instead of showing an empty Drive", async () => {
    const host = createHost({ configured: true });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await userEvent.click(screen.getByRole("button", SIGN_IN));
    act(() => host.finishInBrowser(["https://www.googleapis.com/auth/drive.file"]));
    expect((await screen.findByRole("alert")).textContent).toContain("没有勾选");
    expect(await host.callTool("drive_files", {})).toMatchObject({ note: expect.stringContaining("Incomplete") });
    await expect(host.callTool("drive_read", { file: PLAN.id })).rejects.toThrow("not ticked");
    await userEvent.click(screen.getByRole("button", { name: "重新登录" }));
    act(() => host.finishInBrowser());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("can open Google again without the first page counting as a failure", async () => {
    const host = createHost({ configured: true, files: [PLAN] });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await userEvent.click(screen.getByRole("button", SIGN_IN));
    await userEvent.click(screen.getByRole("button", { name: "重新打开 Google" }));
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => host.finishInBrowser());
    expect(await screen.findByText("Q3 计划")).toBeTruthy();
  });

  it.each([
    ["Authorization failed: access_denied", "取消"],
    ["Authorization timed out", "重试"],
    ["invalid_client: The OAuth client was not found.", "重新生成"]
  ])("explains \"%s\" calmly and lets the user try again", async (message, words) => {
    const host = createHost({ configured: true });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await userEvent.click(screen.getByRole("button", SIGN_IN));
    act(() => host.failInBrowser(message));
    expect((await screen.findByRole("alert")).textContent).toContain(words);
    expect(host.ui.notify).not.toHaveBeenCalled();
    expect(screen.getByRole("button", SIGN_IN)).toBeTruthy();
  });

  it("asks for a new sign-in when Google ended the old one, and disconnects without losing the credentials", async () => {
    const host = createHost({ connected: true, files: [PLAN] });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await screen.findByText("Q3 计划");
    act(() => { host.setStatus({ connected: false, needsReauth: true }); });
    expect(screen.getByText("重新登录 Google")).toBeTruthy();
    await act(() => center.disconnect());
    expect(host.connections.disconnect).toHaveBeenCalled();
    expect(screen.getByRole("button", SIGN_IN)).toHaveProperty("disabled", false);
  });
});

describe("what the model can do", () => {
  it("has no tool that changes, shares or deletes", async () => {
    const host = createHost({ connected: true });
    await open(host);
    expect([...host.tools.keys()].sort()).toEqual(["drive_create", "drive_download", "drive_files", "drive_read"]);
  });

  it("searches names and content, also for text with quotes", async () => {
    const host = createHost({ connected: true, files: [PLAN, { ...BUDGET, name: "Bob's \\ budget" }] });
    await open(host);
    const found = await host.callTool<{ files: Array<{ id: string }> }>("drive_files", { query: "Bob's \\" });
    expect(found.files.map(({ id }) => id)).toEqual([BUDGET.id]);
  });

  it("reads a document as Markdown from a pasted link", async () => {
    const host = createHost({ connected: true, files: [PLAN] });
    await open(host);
    const result = await host.callTool<{ text: string }>("drive_read", { file: `${PLAN.webViewLink}?tab=t.0` });
    expect(result.text).toBe("text/markdown|# 计划\n目标 42");
  });

  it("reads one sheet as CSV and names the others", async () => {
    const host = createHost({ connected: true, files: [BUDGET] });
    await open(host);
    const first = await host.callTool<{ text: string; sheets: Array<{ title: string }> }>("drive_read", { file: BUDGET.id });
    expect(first.text).toBe('项目,金额\n差旅,"1,200"');
    expect(first.sheets.map(({ title }) => title)).toEqual(["Q1", "It's Q2"]);
    expect((await host.callTool<{ text: string }>("drive_read", { file: BUDGET.id, sheet: "It's Q2" })).text).toBe("a,b");
    await expect(host.callTool("drive_read", { file: BUDGET.id, sheet: "Q9" })).rejects.toThrow("Q1, It's Q2");
  });

  it("returns a long file in parts that join up", async () => {
    const content = Array.from({ length: 20_000 }, (_, index) => index).join(" ");
    const host = createHost({ connected: true, files: [{ id: "long-text-001", name: "log.txt", mimeType: "text/plain", content }] });
    await open(host);
    let text = "";
    for (let offset: number | undefined = 0; offset !== undefined;) {
      const part: { text: string; nextOffset?: number } = await host.callTool("drive_read", { file: "long-text-001", offset });
      text += part.text;
      offset = part.nextOffset;
    }
    expect(text).toBe(content);
  });

  it("saves files into the working directory under safe names without replacing any", async () => {
    const host = createHost({ connected: true, files: [CONTRACT, PLAN] });
    await open(host);
    await expect(host.callTool("drive_read", { file: CONTRACT.id })).rejects.toThrow("drive_download");
    expect(await host.callTool("drive_download", { file: CONTRACT.id })).toMatchObject({ path: "/work/合同_终稿.pdf" });
    expect(await host.callTool("drive_download", { file: CONTRACT.id })).toMatchObject({ path: "/work/合同_终稿 (2).pdf" });
    expect(await host.callTool("drive_download", { file: PLAN.id })).toMatchObject({ path: "/work/Q3 计划.docx" });
    expect(await host.callTool("drive_download", { file: PLAN.id, format: "pdf" })).toMatchObject({ path: "/work/Q3 计划.pdf", mimeType: "application/pdf" });
    expect(host.disk.get("/work/合同_终稿.pdf")).toBe("%PDF");
  });

  it("refuses a file that is too large before downloading it", async () => {
    const host = createHost({ connected: true, files: [{ ...CONTRACT, size: String(40 * 1024 * 1024) }] });
    await open(host);
    const before = host.requests.length;
    await expect(host.callTool("drive_download", { file: CONTRACT.id })).rejects.toThrow("32 MB");
    expect(host.requests.length - before).toBe(1);
  });

  it("creates a Google Doc from Markdown and shows it in the list", async () => {
    const host = createHost({ connected: true });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await screen.findByText(/还没有文件/u);
    await act(() => host.callTool("drive_create", { kind: "document", name: "周报", content: "# 周报\n- 完成" }));
    expect(await screen.findByText("周报")).toBeTruthy();
    expect([...host.drive.values()][0]).toMatchObject({ mimeType: "application/vnd.google-apps.document", content: "# 周报\n- 完成" });
  });

  it("says when a file is out of reach, and to connect when nothing is", async () => {
    const host = createHost({ connected: true });
    await open(host);
    await expect(host.callTool("drive_read", { file: "https://docs.google.com/document/d/not-mine-00001/edit" })).rejects.toThrow("no access");
    await expect(host.callTool("drive_read", { file: "my plan" })).rejects.toThrow("Not a Google Drive file id");
    const offline = createHost();
    await open(offline);
    await expect(offline.callTool("drive_files", {})).rejects.toThrow("not connected");
  });
});

describe("Google's answers", () => {
  it("renews an expired token once and carries on", async () => {
    const host = createHost({ connected: true, files: [PLAN] });
    await open(host);
    host.expireToken();
    expect((await host.callTool<{ files: unknown[] }>("drive_files", {})).files).toHaveLength(1);
    expect(host.connections.getAccessToken).toHaveBeenLastCalledWith("google", { forceRefresh: true });
  });

  it.each([
    [403, "userRateLimitExceeded", "稍后再试"],
    [403, "accessNotConfigured", "没有启用"],
    [403, "exportSizeLimitExceeded", "10 MB"],
    [403, "insufficientFilePermissions", "不允许"],
    [503, "backendError", "稍后再试"]
  ])("explains %i %s", async (status, reason, words) => {
    const host = createHost({ connected: true, files: [PLAN] });
    const center = await open(host);
    host.fail(status, reason);
    await expect(host.callTool("drive_files", {})).rejects.toThrow(words);
    render(<DriveWorkspaceView center={center} />);
    expect((await screen.findByRole("alert")).textContent).toContain(words);
  });

  it("reports an unreachable Google as a network problem", async () => {
    const host = createHost({ connected: true });
    await open(host);
    vi.mocked(host.context.network.request).mockRejectedValueOnce(new Error("Plugin network request failed (ERR_CONNECTION_TIMED_OUT)"));
    await expect(host.callTool("drive_files", {})).rejects.toThrow("代理");
  });

  it("narrows the list to a search", async () => {
    const host = createHost({ connected: true, files: [PLAN, BUDGET] });
    const center = await open(host);
    render(<DriveWorkspaceView center={center} />);
    await screen.findByText("Q3 计划");
    await userEvent.type(screen.getByRole("searchbox"), "预算{Enter}");
    await waitFor(() => expect(screen.queryByText("Q3 计划")).toBeNull());
    expect(screen.getByText("预算")).toBeTruthy();
  });
});

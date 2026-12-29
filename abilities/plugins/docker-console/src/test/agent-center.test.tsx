import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentCenterPage } from "../features/agent-center/components/agent-center-page";
import { container, type FakeContainer } from "./fake-docker";
import { createHost, HostFrame, type Host } from "./host-double";

const hosts: Host[] = [];
afterEach(() => {
  cleanup();
  for (const host of hosts.splice(0)) host.deck.dispose();
});

async function setup(containers: FakeContainer[] = [], settings: Record<string, unknown> = {}): Promise<Host> {
  const host = createHost(containers, { storage: { "settings.json": { oncallMode: "notify", ...settings } } });
  hosts.push(host);
  await host.ready();
  return host;
}

const renderPage = (host: Host, params: Record<string, string> = {}) =>
  render(
    <HostFrame>
      <AgentCenterPage deck={host.deck} params={params} />
    </HostFrame>
  );

describe("agent center", () => {
  it("explains each permission level and asks before turning on automatic handling", async () => {
    const user = userEvent.setup();
    const host = await setup([container("web")]);
    renderPage(host);

    expect(screen.getByText("Agent 权限")).toBeTruthy();
    expect(screen.getByText("Agent 每次要改什么都会先问你，你点了批准才会执行。")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "自动处理" }));
    expect(host.deck.settings.current().autonomy).toBe("confirm");
    expect(screen.getByText("开启自动处理？")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "开启自动处理" }));
    await waitFor(() => expect(host.deck.settings.current().autonomy).toBe("autopilot"));
    expect(screen.getByText(/启动、停止、重启、暂停/)).toBeTruthy();
    expect(screen.getByText(/强制结束/)).toBeTruthy();
    expect(screen.getByText(/只直接处理出问题的那个容器/)).toBeTruthy();
    expect(screen.getByText(/按 Compose 配置创建或构建/)).toBeTruthy();
    expect(screen.queryByText(/Compose up 会直接执行/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "只看不动" }));
    await waitFor(() => expect(host.deck.settings.current().autonomy).toBe("observe"));
  });

  it("edits on-call mode, model, daily limit, guard switch and protected containers", async () => {
    const user = userEvent.setup();
    const host = await setup([container("web"), container("cache")]);
    renderPage(host);

    expect(screen.getByText(/值班只在 Vetta 运行时工作/)).toBeTruthy();

    // Daily limit stepper.
    await user.click(screen.getByRole("button", { name: "增加" }));
    await waitFor(() => expect(host.deck.settings.current().oncallDailyLimit).toBe(21));

    // Model picker from the host.
    await user.click(screen.getByRole("button", { name: "诊断模型" }));
    await waitFor(() => expect(host.deck.settings.current().oncallModel).toBe("test/other"));

    // Guard shell switch and the explanation of what it can and cannot stop.
    expect(screen.getByText(/拦下 Agent 用命令行工具执行的删除类命令/)).toBeTruthy();
    expect(screen.getByText(/你自己在终端里敲的命令不受影响/)).toBeTruthy();
    await user.click(screen.getByRole("switch", { name: "终端防绕过" }));
    await waitFor(() => expect(host.deck.settings.current().guardShell).toBe(false));

    // Protected containers: search and pick one.
    const search = screen.getByLabelText("搜索容器");
    await user.type(search, "web");
    expect(screen.queryByText("cache")).toBeNull();
    expect(screen.getByText("运行中")).toBeTruthy();
    expect(screen.queryByText("running")).toBeNull();
    await user.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(host.deck.settings.current().protectedContainers).toEqual(["web"]));
    expect(screen.getByText("已选 1 个")).toBeTruthy();
    // Selected containers move to the top of the list.
    await user.clear(search);
    const first = screen.getAllByRole("checkbox")[0]!.closest("label");
    expect(first?.textContent).toContain("web");
  });

  it("lists incidents, shows evidence and diagnosis, and hands off without raw logs", async () => {
    const user = userEvent.setup();
    const sick = container("sick", { health: "unhealthy", healthOutput: "connection refused password=hunter2", logs: ["ERROR secret=topsecret"] });
    const host = await setup([sick]);
    await host.deck.oncall.start();
    await Promise.resolve();
    const incident = host.deck.oncall.incidents.get()[0]!;
    host.ai.chat = vi.fn().mockResolvedValue({
      modelKey: "test/model", text: "", stopReason: "toolUse",
      toolCalls: [{ id: "c1", name: "conclude", arguments: { rootCause: "数据库连不上", report: "## 报告\n\n数据库地址不可达。" } }],
      usage: { inputTokens: 8, outputTokens: 2, totalTokens: 10 }
    }) as unknown as typeof host.ai.chat;

    const view = renderPage(host);
    const row = screen.getByRole("button", { name: /sick/ });
    expect(row.textContent).toContain("健康检查失败");
    await user.click(row);
    expect(host.ui.openWorkspaceView).toHaveBeenCalledWith("docker", { params: { tab: "agent", incident: incident.id, section: "incidents" } });

    view.rerender(
      <HostFrame>
        <AgentCenterPage deck={host.deck} params={{ tab: "agent", incident: incident.id }} />
      </HostFrame>
    );
    expect(screen.getByText("现场证据")).toBeTruthy();
    expect(screen.getByText(/connection refused/)).toBeTruthy();
    expect(screen.getByText(/connection refused/).textContent).not.toContain("hunter2");

    await user.click(screen.getByRole("button", { name: "诊断" }));
    await waitFor(() => expect(host.deck.oncall.incidents.get()[0]!.diagnosis?.status).toBe("done"));
    await waitFor(() => expect(screen.getByText("数据库连不上")).toBeTruthy());
    expect(screen.getByText(/数据库地址不可达/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /交给 Agent 继续处理/ }));
    expect(host.conversation.insertText).toHaveBeenCalledTimes(1);
    const prompt = (host.conversation.insertText as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    expect(prompt).toContain("sick");
    expect(prompt).toContain("数据库连不上");
    expect(prompt).not.toContain("topsecret");

    await user.click(screen.getByRole("button", { name: /忽略这条/ }));
    expect(host.deck.oncall.incidents.get()[0]).toMatchObject({ status: "dismissed" });

    await user.click(screen.getByRole("button", { name: /以后不看这个容器/ }));
    await waitFor(() => expect(host.deck.settings.current().oncallIgnored).toContain("sick"));
  });

  it("shows waiting approvals and lets the user inspect and clear operation history", async () => {
    const user = userEvent.setup();
    const host = await setup([container("web"), container("cache")]);
    const cache = host.deck.store.find("cache")!;
    const waiting = host.deck.gate.submit({ kind: "container", action: "restart", container: { id: cache.id, name: cache.name } }, { kind: "agent", sessionId: "s1" }, "looks stuck");
    const done = host.deck.gate.submit({ kind: "container", action: "restart", container: { id: cache.id, name: cache.name } }, { kind: "user" });
    await host.deck.gate.settled(done.id);

    renderPage(host, { operation: waiting.id });
    expect(screen.getByText("待审批")).toBeTruthy();
    expect(screen.getAllByText("docker restart cache").length).toBeGreaterThan(0);

    // Expand the finished record to see its output and reason.
    const historyRow = screen.getAllByRole("button", { expanded: false }).find((button) => button.textContent?.includes("已完成"));
    expect(historyRow).toBeTruthy();
    await user.click(historyRow!);
    expect(screen.getByText("looks stuck")).toBeTruthy();
    expect(screen.getByText("done")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /清空记录/ }));
    expect(screen.getByText("清空操作记录？")).toBeTruthy();
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "清空" }));
    // Open requests stay; finished history is cleared.
    await waitFor(() => expect(host.deck.gate.records.get().map((record) => record.id)).toEqual([waiting.id]));
  });

  it("stays usable while Docker is not connected", async () => {
    const host = createHost([], { storage: { "settings.json": { oncallMode: "notify", protectedContainers: ["db"] } } });
    hosts.push(host);
    host.docker.state.down = true;
    await Promise.all([host.deck.settings.load(), host.deck.gate.load()]);
    host.deck.store.start();
    await waitFor(() => expect(host.deck.store.state.get().status).toBe("unavailable"));
    renderPage(host);
    expect(screen.getByText(/Docker 未连接/)).toBeTruthy();
    expect(screen.getByText("Agent 权限")).toBeTruthy();
    expect(screen.getByText("设置")).toBeTruthy();
    // Protected names saved earlier are still shown even without the container list.
    expect(screen.getByText("db")).toBeTruthy();
  });
});

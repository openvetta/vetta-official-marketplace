import { __ActivityTabContext, __PluginI18nContext } from "@vetta-org/plugin-sdk";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConsoleDeck } from "../console-deck";
import type { ContainerSummary, LogLine, StatsSample } from "../domain/docker-types";
import { ContainersPage } from "../features/containers/components/containers-page";
import { filterContainers, groupContainers } from "../features/containers/services/container-groups";
import { containerStatus } from "../features/containers/services/container-status";
import { buildHandoffPrompt } from "../features/containers/services/handoff-prompt";
import { appendLogLines, filterLogLines } from "../features/containers/services/log-lines";
import { deriveRates } from "../features/containers/services/stats-series";
import { ProjectPanel } from "../features/project-panel/components/project-panel";
import { useProjectTab } from "../features/project-panel/hooks/use-project-tab";
import { matchProject } from "../features/project-panel/services/project-match";
import { container } from "./fake-docker";
import { createHost, en, HostFrame, zh, type Host } from "./host-double";

const hosts: Host[] = [];
const open = async (...input: Parameters<typeof createHost>): Promise<Host> => {
  const host = createHost(...input);
  hosts.push(host);
  await host.ready();
  return host;
};

afterEach(() => {
  cleanup();
  for (const host of hosts.splice(0)) host.deck.dispose();
});

const renderContainers = (host: Host, params: Record<string, string> = {}) => render(
  <HostFrame>
    <ContainersPage deck={host.deck} params={params as never} />
  </HostFrame>
);

const logCalls = (host: Host): string[][] => vi.mocked(host.docker.command.run).mock.calls
  .map((call) => call[1] as string[])
  .filter((args) => args[0] === "logs");

describe("container list", () => {
  it("groups by Compose project, searches and filters", async () => {
    const host = await open([
      container("shop-api-1", { project: "shop", service: "api" }),
      container("shop-db-1", { project: "shop", service: "db", status: "exited", exitCode: 1 }),
      container("blog-web-1", { project: "blog", service: "web", health: "unhealthy" }),
      container("cache")
    ]);
    renderContainers(host);
    expect(screen.getByText("shop")).toBeTruthy();
    expect(screen.getByText("blog")).toBeTruthy();
    expect(screen.getByText("未分组")).toBeTruthy();
    expect(screen.getByText("shop-api-1")).toBeTruthy();
    expect(screen.getByText("cache")).toBeTruthy();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("搜索容器、镜像或项目"), "blog");
    expect(screen.queryByText("shop-api-1")).toBeNull();
    expect(screen.getByText("blog-web-1")).toBeTruthy();
    expect(screen.getByRole("button", { name: /全部/ }).textContent).toContain("1");
    expect(screen.getByRole("button", { name: /运行中/ }).textContent).toContain("1");
    expect(screen.getByRole("button", { name: /有问题/ }).textContent).toContain("1");
    await user.click(screen.getByRole("button", { name: "清除搜索" }));
    expect(screen.getByText("shop-api-1")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /有问题/ }));
    expect(screen.queryByText("shop-api-1")).toBeNull();
    expect(screen.getByText("shop-db-1")).toBeTruthy();
    expect(screen.getByText("blog-web-1")).toBeTruthy();

    await user.type(screen.getByLabelText("搜索容器、镜像或项目"), "zzz");
    expect(screen.getByText("没有符合条件的容器")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(screen.getByText("shop-api-1")).toBeTruthy();
  });

  it("shows live CPU and memory on running rows and keeps a placeholder slot before sampling", async () => {
    const host = await open([container("web-1", { project: "shop", service: "web" })]);
    const id = host.deck.store.find("web-1")!.id;
    renderContainers(host);
    expect(screen.getAllByText("—").length).toBe(2);
    const sample: StatsSample = {
      at: Date.now(), cpuPercent: 4.5, memoryBytes: 100 * 1024 ** 2, memoryLimitBytes: 1024 ** 3,
      networkRxBytes: 0, networkTxBytes: 0, blockReadBytes: 0, blockWriteBytes: 0, pids: 1
    };
    act(() => { host.deck.store.state.update((state) => ({ ...state, stats: new Map([[id, [sample]]]) })); });
    expect(screen.getByText("4.5%")).toBeTruthy();
    expect(screen.getByText("100 MB")).toBeTruthy();
    expect(screen.queryAllByText("—")).toHaveLength(0);
  });

  it("writes the selection into the address and runs project-wide actions", async () => {
    const host = await open([
      container("shop-api-1", { project: "shop", service: "api", workingDir: "/work/shop" }),
      container("shop-db-1", { project: "shop", service: "db", workingDir: "/work/shop", status: "exited", exitCode: 0 })
    ]);
    renderContainers(host);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /shop-api-1/ }));
    expect(host.ui.openWorkspaceView).toHaveBeenCalledWith("docker", {
      params: { tab: "containers", container: "shop-api-1", section: "logs" }
    });

    await user.click(screen.getByRole("button", { name: "停止整个项目 shop" }));
    await waitFor(() => expect(host.docker.changes.some((args) => args[0] === "compose" && args.includes("stop") && args.includes("shop"))).toBe(true));

    await user.click(screen.getByRole("button", { name: "启动整个项目 shop" }));
    await waitFor(() => expect(host.docker.changes.some((args) => args[0] === "compose" && args.includes("start") && args.includes("shop"))).toBe(true));
  });
});

describe("container details", () => {
  it("follows logs, separates stderr, highlights search and pauses", async () => {
    const web = container("web-1", {
      project: "shop", service: "web",
      logs: ["INFO boot", "INFO listening"],
      errorLogs: ["Error: connect ECONNREFUSED db:5432"]
    });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "logs" });
    await waitFor(() => expect(screen.getByText("INFO boot")).toBeTruthy());
    expect(screen.getByText("Error: connect ECONNREFUSED db:5432")).toBeTruthy();
    const stderrRow = screen.getByText("Error: connect ECONNREFUSED db:5432").closest("[data-stream]");
    expect(stderrRow?.getAttribute("data-stream")).toBe("stderr");
    expect(within(stderrRow as HTMLElement).getByText("err")).toBeTruthy();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("搜索日志"), "ECONNREFUSED");
    expect(screen.queryByText("INFO boot")).toBeNull();
    expect(screen.getByText("1 条匹配")).toBeTruthy();
    expect(document.querySelector("mark")?.textContent).toBe("ECONNREFUSED");
    await user.click(screen.getByRole("button", { name: "清除搜索" }));
    expect(screen.getByText("INFO boot")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "暂停日志" }));
    expect(screen.getByText("已暂停")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "继续日志" }));
    expect(screen.getByText("实时跟随")).toBeTruthy();
  });

  it("polls with since and drops the repeated line", async () => {
    const web = container("web-1", { project: "shop", service: "web", logs: ["line one"] });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "logs" });
    await waitFor(() => expect(screen.getByText("line one")).toBeTruthy());
    const before = logCalls(host).length;
    web.logs!.push("line two");
    await waitFor(() => expect(screen.getByText("line two")).toBeTruthy(), { timeout: 2_500 });
    expect(screen.getAllByText("line one")).toHaveLength(1);
    expect(logCalls(host).length).toBeGreaterThan(before);
    expect(logCalls(host).at(-1)).toContain("--since");
  });

  it("stops following when scrolled up and offers back to bottom", async () => {
    const host = await open([container("web-1", { project: "shop", service: "web", logs: ["a", "b", "c"] })]);
    renderContainers(host, { container: "web-1", section: "logs" });
    await waitFor(() => expect(screen.getByText("a")).toBeTruthy());
    const log = screen.getByRole("log");
    let scrollTop = 0;
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(log, "scrollTop", { configurable: true, get: () => scrollTop, set: (value: number) => { scrollTop = value; } });
    fireEvent.scroll(log);
    const back = screen.getByRole("button", { name: "回到底部" });
    await userEvent.setup().click(back);
    expect(screen.queryByRole("button", { name: "回到底部" })).toBeNull();
  });

  it("restarts through the gate and reports failures", async () => {
    const web = container("web-1", { project: "shop", service: "web" });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "logs" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "重启" }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["restart", web.id]));

    host.docker.state.replies[`restart ${web.id}`] = { stderr: "daemon says no", exitCode: 1 };
    await user.click(screen.getByRole("button", { name: "重启" }));
    await waitFor(() => expect(host.ui.notify).toHaveBeenCalled());
    const notices = vi.mocked(host.ui.notify).mock.calls as unknown as Array<[{ message: string; error?: Error }]>;
    const notice = notices.at(-1)![0];
    expect(notice.message).toContain("web-1");
    expect(notice.error?.message).toContain("daemon says no");
  });

  it("asks before deleting and shows the command", async () => {
    const web = container("web-1", { project: "shop", service: "web" });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "logs" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "删除" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("删除容器 web-1")).toBeTruthy();
    expect(within(dialog).getByText("docker rm --force web-1")).toBeTruthy();
    expect(host.docker.changes.some((args) => args[0] === "rm")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "删除" }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["rm", "--force", web.id]));
    expect(host.ui.openWorkspaceView).toHaveBeenCalledWith("docker", { params: { tab: "containers" } });
  });

  it("updates memory and CPU limits from the dialog", async () => {
    const web = container("web-1", { project: "shop", service: "web", memoryLimit: 24 * 1024 * 1024 });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "logs" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "资源上限" }));
    const dialog = await screen.findByRole("dialog");
    const memory = within(dialog).getByLabelText("内存上限（MB）");
    const cpu = within(dialog).getByLabelText("CPU 上限（核）");
    expect((memory as HTMLInputElement).value).toBe("24");

    await user.clear(memory);
    await user.type(memory, "2");
    expect(within(dialog).getByText("内存至少 6 MB")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "应用" }) as HTMLButtonElement).disabled).toBe(true);

    await user.clear(memory);
    await user.type(memory, "64");
    await user.type(cpu, "0.5");
    expect(within(dialog).getByText(/docker update --memory 67108864 --memory-swap 134217728 --cpus 0.5/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "应用" }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["update", "--memory", "67108864", "--memory-swap", "134217728", "--cpus", "0.5", web.id]));
  });

  it("protects a container from agents", async () => {
    const host = await open([container("web-1", { project: "shop", service: "web" })]);
    renderContainers(host, { container: "web-1", section: "logs" });
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: "Agent 不可碰" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(toggle);
    await waitFor(() => expect(host.deck.settings.current().protectedContainers).toContain("web-1"));
    expect(screen.getByRole("button", { name: "Agent 不可碰" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows usage curves and derived rates", async () => {
    const web = container("web-1", { project: "shop", service: "web", memoryLimit: 1024 ** 3 });
    const host = await open([web]);
    const id = host.deck.store.find("web-1")!.id;
    const samples: StatsSample[] = [
      { at: 1000, cpuPercent: 10, memoryBytes: 100 * 1024 ** 2, memoryLimitBytes: 1024 ** 3, networkRxBytes: 1000, networkTxBytes: 0, blockReadBytes: 0, blockWriteBytes: 0, pids: 2 },
      { at: 2000, cpuPercent: 20, memoryBytes: 200 * 1024 ** 2, memoryLimitBytes: 1024 ** 3, networkRxBytes: 3000, networkTxBytes: 500, blockReadBytes: 1000, blockWriteBytes: 0, pids: 3 },
      { at: 3000, cpuPercent: 30, memoryBytes: 150 * 1024 ** 2, memoryLimitBytes: 1024 ** 3, networkRxBytes: 1000, networkTxBytes: 1500, blockReadBytes: 1000, blockWriteBytes: 200, pids: 3 }
    ];
    host.deck.store.state.update((state) => ({ ...state, stats: new Map([[id, samples]]) }));
    renderContainers(host, { container: "web-1", section: "usage" });
    expect(screen.getAllByText("30%").length).toBeGreaterThan(0);
    expect(screen.getByText("峰值 30%")).toBeTruthy();
    expect(screen.getAllByText("150 MB").length).toBeGreaterThan(0);
    expect(screen.getByText("上限 1.00 GB")).toBeTruthy();
    const rx = screen.getByText("网络接收").closest("section")!;
    expect(within(rx).getByText("0 B/s")).toBeTruthy();
    const tx = screen.getByText("网络发送").closest("section")!;
    expect(within(tx).getByText("1000 B/s")).toBeTruthy();
    const diskWrite = screen.getByText("磁盘写入").closest("section")!;
    expect(within(diskWrite).getByText("200 B/s")).toBeTruthy();
  });

  it("opens published TCP ports and keeps sensitive environment values hidden", async () => {
    const web = container("web-1", {
      project: "shop", service: "web",
      health: "unhealthy", healthOutput: "connection refused on :9000",
      ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "38080" }], "53/udp": [{ HostIp: "0.0.0.0", HostPort: "5353" }] },
      mounts: [{ Type: "volume", Name: "shop_data", Source: "/var/lib/docker/volumes/shop_data/_data", Destination: "/data", RW: false }],
      networks: ["front"],
      env: ["API_TOKEN=demo-not-a-real-token", "NODE_ENV=production"]
    });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "config" });
    const user = userEvent.setup();
    expect(screen.getAllByText("不健康").length).toBeGreaterThan(0);
    expect(within(screen.getByRole("heading", { level: 1 }).parentElement!).queryByText("运行中")).toBeNull();

    await user.click(screen.getByRole("button", { name: "在浏览器中打开 http://localhost:38080" }));
    expect(host.ui.openExternal).toHaveBeenCalledWith("http://localhost:38080");
    expect(screen.getByText("shop_data")).toBeTruthy();
    expect(screen.getByText("connection refused on :9000")).toBeTruthy();
    expect(screen.getByText("只读")).toBeTruthy();

    expect(screen.queryByText("API_TOKEN")).toBeNull();
    await user.click(screen.getByRole("button", { name: "读取环境变量" }));
    await waitFor(() => expect(screen.getByText("API_TOKEN")).toBeTruthy());
    expect(screen.getByText("NODE_ENV")).toBeTruthy();
    expect(screen.getByText("production")).toBeTruthy();
    expect(screen.queryByText("demo-not-a-real-token")).toBeNull();

    await user.click(screen.getByRole("button", { name: "显示 API_TOKEN" }));
    expect(screen.getByText("demo-not-a-real-token")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "隐藏 API_TOKEN" }));
    expect(screen.queryByText("demo-not-a-real-token")).toBeNull();
  });

  it("reads processes on open and file changes only on click", async () => {
    const host = await open([container("web-1", { project: "shop", service: "web" })]);
    renderContainers(host, { container: "web-1", section: "processes" });
    await waitFor(() => expect(screen.getByText("run --flag")).toBeTruthy());
    const calls = () => vi.mocked(host.docker.command.run).mock.calls.map((call) => call[1] as string[]);
    expect(calls().some((args) => args[0] === "container" && args[1] === "diff")).toBe(false);

    await userEvent.setup().click(screen.getByRole("button", { name: "查看文件改动" }));
    await waitFor(() => expect(screen.getByText("/etc/new")).toBeTruthy());
    expect(screen.getByText("/etc")).toBeTruthy();
    expect(calls().some((args) => args[0] === "container" && args[1] === "diff")).toBe(true);
  });

  it("hands a container to the agent without logs or secrets", async () => {
    const web = container("web-1", {
      project: "shop", service: "web", workingDir: "/work/shop",
      status: "exited", exitCode: 2, logs: ["password=hunter2"], errorLogs: ["secret-token-abc"]
    });
    const host = await open([web]);
    renderContainers(host, { container: "web-1", section: "logs" });
    await waitFor(() => expect(screen.getByText("password=hunter2")).toBeTruthy());
    await userEvent.setup().click(screen.getByRole("button", { name: "交给 Agent" }));
    await waitFor(() => expect(host.conversation.sendPrompt).toHaveBeenCalled());
    expect(host.conversation.createSession).toHaveBeenCalledWith("/work/shop");
    const prompts = vi.mocked(host.conversation.sendPrompt).mock.calls as unknown as Array<[string]>;
    const prompt = prompts[0]![0];
    expect(prompt).toContain("web-1");
    expect(prompt).toContain("exited");
    expect(prompt).toContain("2");
    expect(prompt).toContain("docker_operate");
    expect(prompt).not.toContain("hunter2");
    expect(prompt).not.toContain("secret-token-abc");
  });
});

describe("project panel", () => {
  it("matches the folder to its Compose project without matching siblings", async () => {
    const host = await open([container("shop-api-1", { project: "shop", service: "api", workingDir: "/repo/docker" })]);
    const containers = host.deck.store.state.get().containers;
    expect(matchProject("/repo/docker", containers)?.name).toBe("shop");
    expect(matchProject("/repo/docker/src", containers)?.name).toBe("shop");
    expect(matchProject("/repo", containers)?.name).toBe("shop");
    expect(matchProject("/repo2", containers)).toBeNull();
    expect(matchProject("/other", containers)).toBeNull();

    const parsed = containers[0]!;
    const configOnly: ContainerSummary = {
      ...parsed,
      compose: { project: "app", service: "web", workingDir: null, configFiles: ["/srv/app/compose.yml"], environmentFiles: [], dependsOn: [] }
    };
    expect(matchProject("/srv/app", [configOnly])?.name).toBe("app");
    expect(matchProject("/srv/app/web", [configOnly])?.name).toBe("app");
    expect(matchProject("/srv/application", [configOnly])).toBeNull();

    const nested = await open([
      container("outer-1", { project: "outer", service: "web", workingDir: "/repo" }),
      container("inner-1", { project: "inner", service: "web", workingDir: "/repo/docker" })
    ]);
    const nestedContainers = nested.deck.store.state.get().containers;
    expect(matchProject("/repo", nestedContainers)?.name).toBe("outer");
    expect(matchProject("/repo/docker", nestedContainers)?.name).toBe("inner");
  });

  it("offers the tab only where containers match, without watching the store", async () => {
    const host = await open([container("shop-api-1", { project: "shop", service: "api", workingDir: "/repo", health: "unhealthy" })]);
    const watch = vi.spyOn(host.deck.store, "watch");
    const Probe = ({ deck, cwd }: { deck: ConsoleDeck; cwd: string | null }) => {
      const meta = useProjectTab(deck, cwd);
      return <output data-testid="meta">{JSON.stringify(meta)}</output>;
    };
    const { rerender } = render(<HostFrame><Probe deck={host.deck} cwd="/repo" /></HostFrame>);
    expect(screen.getByTestId("meta").textContent).toBe('{"badge":1}');
    rerender(<HostFrame><Probe deck={host.deck} cwd="/repo2" /></HostFrame>);
    expect(screen.getByTestId("meta").textContent).toBe("null");
    expect(watch).not.toHaveBeenCalled();
  });

  it("shows the project's containers, ports, quick actions and recent errors", async () => {
    const api = container("shop-api-1", {
      project: "shop", service: "api", workingDir: "/repo",
      ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "38080" }] },
      errorLogs: ["ERROR upstream timed out password=hunter2"]
    });
    const host = await open([
      api,
      container("shop-db-1", { project: "shop", service: "db", workingDir: "/repo", status: "exited", exitCode: 1 }),
      container("blog-web-1", { project: "blog", service: "web", workingDir: "/other" })
    ]);
    const watch = vi.spyOn(host.deck.store, "watch");
    render(<HostFrame cwd="/repo"><ProjectPanel deck={host.deck} /></HostFrame>);
    await waitFor(() => expect(screen.getAllByText("shop-api-1").length).toBeGreaterThan(0));
    expect(screen.getByText("shop-db-1")).toBeTruthy();
    expect(screen.queryByText("blog-web-1")).toBeNull();
    expect(screen.getByText(":38080")).toBeTruthy();
    expect(watch).toHaveBeenCalled();

    const rowButton = screen.getAllByText("shop-api-1")[0]!.closest("button")!;
    await userEvent.setup().click(rowButton);
    expect(host.ui.openWorkspaceView).toHaveBeenCalledWith("docker", {
      params: { tab: "containers", container: "shop-api-1", section: "logs" }
    });

    await userEvent.setup().click(screen.getByRole("button", { name: "重启 shop-api-1" }));
    await waitFor(() => expect(host.docker.changes).toContainEqual(["restart", api.id]));

    await waitFor(() => expect(screen.getByText(/ERROR upstream timed out/)).toBeTruthy(), { timeout: 2_000 });
    expect(document.body.textContent).not.toContain("hunter2");
  });

  it("shows an empty state for folders without a Compose project", async () => {
    const host = await open([container("shop-api-1", { project: "shop", service: "api", workingDir: "/repo" })]);
    render(<HostFrame cwd="/elsewhere"><ProjectPanel deck={host.deck} /></HostFrame>);
    expect(screen.getByText("这个目录没有 Compose 项目")).toBeTruthy();
  });

  it("watches the store only while the panel is active", async () => {
    const host = await open([container("shop-api-1", { project: "shop", service: "api", workingDir: "/repo" })]);
    const watch = vi.spyOn(host.deck.store, "watch");
    const tree = (active: boolean) => (
      <__PluginI18nContext.Provider value={{ locales: { zh, en }, defaultLocale: "en" }}>
        <__ActivityTabContext.Provider value={{ cwd: "/repo", active } as never}>
          <ProjectPanel deck={host.deck} />
        </__ActivityTabContext.Provider>
      </__PluginI18nContext.Provider>
    );
    const { rerender } = render(tree(false));
    expect(watch).not.toHaveBeenCalled();
    rerender(tree(true));
    await waitFor(() => expect(watch).toHaveBeenCalled());
  });
});

describe("container services", () => {
  it("drops the repeated line and keeps only the newest lines", () => {
    const line = (timestamp: string, text: string): LogLine => ({ timestamp, stream: "stdout", text, level: null });
    const existing = [line("2026-12-29T01:00:00.000000000Z", "one")];
    const merged = appendLogLines(existing, [
      line("2026-12-29T01:00:00.000000000Z", "one"),
      line("2026-12-29T01:00:01.000000000Z", "two")
    ]);
    expect(merged.map((entry) => entry.text)).toEqual(["one", "two"]);
    const capped = appendLogLines([], [line("a", "1"), line("b", "2"), line("c", "3")], 2);
    expect(capped.map((entry) => entry.text)).toEqual(["2", "3"]);
  });

  it("filters logs by level and text", () => {
    const lines: LogLine[] = [
      { timestamp: "a", stream: "stdout", text: "INFO ready", level: "info" },
      { timestamp: "b", stream: "stderr", text: "Error: boom", level: "error" }
    ];
    expect(filterLogLines(lines, "error", "").map((line) => line.text)).toEqual(["Error: boom"]);
    expect(filterLogLines(lines, "all", "ready").map((line) => line.text)).toEqual(["INFO ready"]);
  });

  it("derives rates from adjacent samples and treats counter resets as zero", () => {
    const base: Omit<StatsSample, "at" | "networkRxBytes" | "networkTxBytes" | "blockReadBytes" | "blockWriteBytes"> = {
      cpuPercent: 1, memoryBytes: 1, memoryLimitBytes: 1, pids: 1
    };
    const samples: StatsSample[] = [
      { ...base, at: 0, networkRxBytes: 100, networkTxBytes: 0, blockReadBytes: 0, blockWriteBytes: 0 },
      { ...base, at: 1000, networkRxBytes: 1100, networkTxBytes: 50, blockReadBytes: 10, blockWriteBytes: 0 },
      { ...base, at: 2000, networkRxBytes: 100, networkTxBytes: 150, blockReadBytes: 5, blockWriteBytes: 20 }
    ];
    const rates = deriveRates(samples);
    expect(rates.map((point) => point.networkRx)).toEqual([0, 1000, 0]);
    expect(rates.map((point) => point.networkTx)).toEqual([0, 50, 100]);
    expect(rates.map((point) => point.blockRead)).toEqual([0, 10, 0]);
  });

  it("groups and filters containers", async () => {
    const host = await open([
      container("b-1", { project: "beta", service: "web" }),
      container("a-1", { project: "alpha", service: "web" }),
      container("solo", { status: "exited", exitCode: 3 })
    ]);
    const containers = host.deck.store.state.get().containers;
    const groups = groupContainers(containers);
    expect(groups.map((group) => group.projectName)).toEqual(["alpha", "beta", null]);
    expect(filterContainers(containers, "problem", "").map((item) => item.name)).toEqual(["solo"]);
    expect(filterContainers(containers, "running", "alpha").map((item) => item.name)).toEqual(["a-1"]);
  });

  it("maps state and health to one status label and tone", () => {
    const base: ContainerSummary = {
      id: "abc", name: "web-1", image: "nginx", imageId: "sha", command: "", createdAt: "2026-12-29T00:00:00Z",
      state: "running", health: null, healthLog: [], healthFailingStreak: 0, exitCode: 0, oomKilled: false, error: "",
      startedAt: new Date().toISOString(), finishedAt: null, restartCount: 0, restartPolicy: "always", memoryLimitBytes: 0,
      cpuLimit: 0, privileged: false, networkMode: "bridge", tty: false, ports: [], mounts: [], networks: [], labels: [], compose: null
    } as unknown as ContainerSummary;
    expect(containerStatus({ ...base, health: "unhealthy" })).toMatchObject({ tone: "danger", key: "containers.health.unhealthy" });
    expect(containerStatus({ ...base, health: "starting" })).toMatchObject({ tone: "busy", key: "containers.health.starting" });
    expect(containerStatus({ ...base, health: null })).toMatchObject({ tone: "ok", key: "containers.state.running" });
    expect(containerStatus({ ...base, restartCount: 4, startedAt: new Date().toISOString() })).toMatchObject({ tone: "danger", key: "containers.state.crashLoop" });
    expect(containerStatus({ ...base, restartCount: 4, startedAt: new Date(Date.now() - 5 * 60_000).toISOString() })).toMatchObject({ key: "containers.state.running" });
    expect(containerStatus({ ...base, state: "exited", exitCode: 3, startedAt: null })).toMatchObject({ tone: "warn", key: "containers.exitedWithCode", params: { code: 3 } });
  });

  it("builds a handoff prompt without logs or secrets", () => {
    const summary: ContainerSummary = {
      id: "abc", name: "web-1", image: "nginx", imageId: "sha", command: "", createdAt: "2026-12-29T00:00:00Z",
      state: "exited", health: null, healthLog: [], healthFailingStreak: 0, exitCode: 3, oomKilled: false, error: "",
      startedAt: null, finishedAt: null, restartCount: 2, restartPolicy: "always", memoryLimitBytes: 0, cpuLimit: 0,
      privileged: false, networkMode: "bridge", tty: false, ports: [], mounts: [], networks: [], labels: {},
      compose: { project: "shop", service: "web", workingDir: "/repo", configFiles: [], environmentFiles: [], dependsOn: [] }
    };
    const zhPrompt = buildHandoffPrompt(summary, "zh-CN");
    expect(zhPrompt).toContain("web-1");
    expect(zhPrompt).toContain("exited");
    expect(zhPrompt).toContain("3");
    expect(zhPrompt).toContain("docker_operate");
    expect(zhPrompt).toContain("shop");
    const enPrompt = buildHandoffPrompt(summary, "en");
    expect(enPrompt).toContain("web-1");
    expect(enPrompt).toContain("Exit code: 3");
    expect(enPrompt).toContain("docker_");
  });
});

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContainerSummary, DockerEvent, EngineInfo, StatsSample } from "../domain/docker-types";
import type { Incident } from "../domain/incident-types";
import { Observable } from "../shared/state/observable";
import { OverviewPage } from "../features/overview/components/overview-page";
import { buildAttentionItems } from "../features/overview/services/attention-items";
import { buildEventFeed, eventMessage, mergeEvents } from "../features/overview/services/event-feed";
import { CPU_CEILINGS, MEMORY_CEILINGS, chartWindow, nextCeiling } from "../features/overview/services/chart-scale";
import { countContainers } from "../features/overview/services/overview-counts";
import { rankByCpu, rankByMemory } from "../features/overview/services/resource-ranking";
import { aggregateSystemSeries, systemCapacity } from "../features/overview/services/system-metrics";
import { container, id as fakeId } from "./fake-docker";
import { createHost, HostFrame, type Host } from "./host-double";

const hosts: Host[] = [];
const openHost = async (...input: Parameters<typeof createHost>): Promise<Host> => {
  const host = createHost(...input);
  hosts.push(host);
  await host.ready();
  return host;
};
afterEach(() => {
  cleanup();
  for (const host of hosts.splice(0)) host.deck.dispose();
});

const engine: EngineInfo = {
  id: "test-engine",
  name: "test",
  operatingSystem: "Test",
  serverVersion: "28.0.0",
  architecture: "arm64",
  kernelVersion: "6",
  cpus: 4,
  memoryBytes: 8_000_000_000,
  storageDriver: "overlay2",
  rootDir: "/var/lib/docker"
};

const summary = (name: string, changes: Partial<ContainerSummary> = {}): ContainerSummary => ({
  id: fakeId(name),
  name,
  image: `${name}:latest`,
  imageId: `sha256:${fakeId(name)}`,
  command: "run",
  createdAt: "2026-12-01T00:00:00Z",
  state: "running",
  health: null,
  healthLog: [],
  healthFailingStreak: 0,
  exitCode: 0,
  oomKilled: false,
  error: "",
  startedAt: null,
  finishedAt: null,
  restartCount: 0,
  restartPolicy: "no",
  memoryLimitBytes: 0,
  cpuLimit: 0,
  privileged: false,
  networkMode: "bridge",
  tty: false,
  ports: [],
  mounts: [],
  networks: [{ name: "bridge", ipAddress: null, aliases: [] }],
  labels: {},
  compose: null,
  ...changes
});

const sample = (at: number, cpuPercent: number, memoryBytes: number, extra: Partial<StatsSample> = {}): StatsSample => ({
  at,
  cpuPercent,
  memoryBytes,
  memoryLimitBytes: 0,
  networkRxBytes: 0,
  networkTxBytes: 0,
  blockReadBytes: 0,
  blockWriteBytes: 0,
  pids: 1,
  ...extra
});

const event = (changes: Pick<DockerEvent, "name" | "action" | "at"> & Partial<DockerEvent>): DockerEvent => ({
  key: `${changes.name}:${changes.action}:${changes.at}`,
  type: "container",
  detail: null,
  actorId: changes.name,
  image: null,
  exitCode: null,
  signal: null,
  attributes: {},
  ...changes
});

const incident = (changes: Partial<Incident> & Pick<Incident, "id" | "containerId" | "containerName">): Incident => ({
  kind: "unhealthy",
  composeProject: "shop",
  openedAt: Date.now() - 60_000,
  lastSeenAt: Date.now() - 5_000,
  occurrences: 1,
  status: "open",
  closedAt: null,
  evidence: { exitCode: null, restartCount: 0, memoryBytes: null, memoryLimitBytes: null, healthOutput: null, logTail: [] },
  diagnosis: null,
  ...changes
});

function setIncidents(host: Host, incidents: Incident[]): void {
  (host.deck.incidents.incidents as unknown as Observable<readonly Incident[]>).set(incidents);
}

function setStore(host: Host, changes: Partial<ReturnType<typeof host.deck.store.state.get>>): void {
  act(() => {
    host.deck.store.state.update((state) => ({ ...state, engine, ...changes }));
  });
}

const renderOverview = (host: Host) => render(
  <HostFrame>
    <OverviewPage deck={host.deck} params={{ tab: "overview" }} />
  </HostFrame>
);

describe("overview numbers", () => {
  it("adds container samples by timestamp, not by index", () => {
    const stats = new Map<string, StatsSample[]>([
      ["a", [sample(1_000, 10, 100), sample(2_000, 20, 200)]],
      ["b", [sample(2_000, 5, 50), sample(3_000, 7, 70)]]
    ]);
    expect(aggregateSystemSeries(stats)).toEqual([
      { at: 1_000, cpuPercent: 10, memoryBytes: 100 },
      { at: 2_000, cpuPercent: 25, memoryBytes: 250 },
      { at: 3_000, cpuPercent: 7, memoryBytes: 70 }
    ]);
    expect(systemCapacity(engine)).toEqual({ cpuPercent: 400, memoryBytes: 8_000_000_000 });
  });

  it("counts running, stopped and problem containers", () => {
    const web = summary("web", { state: "running" });
    const sick = summary("sick", { state: "running", health: "unhealthy" });
    const crasher = summary("crasher", { state: "restarting" });
    const hog = summary("hog", { state: "running" });
    const old = summary("old", { state: "exited", exitCode: 0 });
    const containers = [web, sick, crasher, hog, old];
    expect(countContainers(containers)).toEqual({ running: 4, stopped: 1, problems: 2 });
    // Open incidents add their container once; a second incident on the same container or one on an
    // already-dangerous container does not count twice, and resolved incidents are ignored.
    const counts = countContainers(containers, [
      incident({ id: "i-hog", containerId: hog.id, containerName: hog.name, kind: "memory-pressure" }),
      incident({ id: "i-hog-2", containerId: hog.id, containerName: hog.name, kind: "memory-pressure" }),
      incident({ id: "i-crasher", containerId: crasher.id, containerName: crasher.name, kind: "crash-loop" }),
      incident({ id: "i-web", containerId: web.id, containerName: web.name, status: "resolved" }),
      incident({ id: "i-sick", containerId: sick.id, containerName: sick.name, kind: "unhealthy" })
    ]);
    expect(counts).toEqual({ running: 4, stopped: 1, problems: 3 });
  });

  it("ranks the top CPU and memory users", () => {
    const containers = [summary("a"), summary("b"), summary("c")];
    const latest = new Map<string, StatsSample>([
      [containers[0]!.id, sample(1, 5, 300)],
      [containers[1]!.id, sample(1, 40, 100)],
      [containers[2]!.id, sample(1, 10, 500)]
    ]);
    expect(rankByCpu(containers, latest, 2).map((row) => [row.container.name, row.value])).toEqual([["b", 40], ["c", 10]]);
    expect(rankByMemory(containers, latest, 2).map((row) => [row.container.name, row.value])).toEqual([["c", 500], ["a", 300]]);
    expect(rankByCpu(containers, latest, 2)[0]!.ratio).toBe(1);
  });

  it("raises the chart ceiling at once and lowers it only with headroom", () => {
    let ceiling = nextCeiling(null, 12, CPU_CEILINGS);
    expect(ceiling).toBe(20);
    ceiling = nextCeiling(ceiling, 21, CPU_CEILINGS);
    expect(ceiling).toBe(50);
    ceiling = nextCeiling(ceiling, 19, CPU_CEILINGS);
    expect(ceiling).toBe(50);
    ceiling = nextCeiling(ceiling, 10, CPU_CEILINGS);
    expect(ceiling).toBe(20);
    ceiling = nextCeiling(ceiling, 12, CPU_CEILINGS);
    expect(ceiling).toBe(20);
    expect(nextCeiling(null, 1.5 * 1024 ** 3, MEMORY_CEILINGS)).toBe(2 * 1024 ** 3);
  });

  it("starts the chart window at one minute and grows to 180 samples", () => {
    const short = chartWindow([{ at: 0, value: 1 }, { at: 20_000, value: 2 }]);
    expect(short.start).toBe(-40_000);
    expect(short.end).toBe(20_000);
    const growing = chartWindow([{ at: 0, value: 1 }, { at: 90_000, value: 2 }]);
    expect(growing.start).toBe(0);
    const long = Array.from({ length: 220 }, (_, index) => ({ at: index * 1_000, value: index }));
    const capped = chartWindow(long);
    expect(capped.samples).toHaveLength(180);
    expect(capped.start).toBe(40_000);
    expect(capped.end).toBe(219_000);
  });
});

describe("overview attention and events", () => {
  it("lists each container once and keeps incidents ahead of raw danger states", () => {
    const crasher = summary("shop-crasher-1", { state: "restarting", restartCount: 4 });
    const sick = summary("shop-sick-1", { state: "running", health: "unhealthy" });
    const cache = summary("shop-cache-1", { state: "running" });
    const items = buildAttentionItems(
      [incident({ id: "i1", containerId: crasher.id, containerName: crasher.name, kind: "crash-loop", occurrences: 3 }), incident({ id: "i2", containerId: "gone", containerName: "gone", status: "resolved" })],
      [
        { id: "op1", kind: "container", action: "restart", risk: "routine", target: crasher.name, command: "docker restart x", actor: { kind: "agent", sessionId: "s" }, reason: "stuck", status: "waiting", requestedAt: 10, finishedAt: null, approvedBy: null, refusal: null, output: "" },
        { id: "op2", kind: "container", action: "restart", risk: "routine", target: cache.name, command: "docker restart cache", actor: { kind: "agent", sessionId: "s" }, reason: "refresh", status: "waiting", requestedAt: 20, finishedAt: null, approvedBy: null, refusal: null, output: "" }
      ],
      [crasher, sick, cache]
    );
    expect(items.map((item) => `${item.kind}:${item.containerName}`)).toEqual([
      "incident:shop-crasher-1",
      "operation:shop-cache-1",
      "container:shop-sick-1"
    ]);
    expect(items[2]).toMatchObject({ reason: "unhealthy" });
  });

  it("collapses repeated crashes into one row and describes them plainly", () => {
    const now = 10_000_000;
    const events = [
      event({ name: "crasher", action: "die", exitCode: 1, at: now }),
      event({ name: "crasher", action: "die", exitCode: 1, at: now - 5_000 }),
      event({ name: "crasher", action: "start", at: now - 8_000 }),
      event({ name: "crasher", action: "die", exitCode: 1, at: now - 10_000 }),
      event({ name: "crasher", action: "die", exitCode: 1, at: now - 200_000 })
    ];
    const groups = mergeEvents(events);
    expect(groups.map((group) => [group.event.action, group.count])).toEqual([["die", 3], ["start", 1], ["die", 1]]);
    expect(eventMessage(events[0]!)).toEqual({ key: "overview.events.died", params: { name: "crasher", code: 1 } });
    expect(eventMessage(event({ name: "web", action: "health_status", detail: "unhealthy", at: now })).key).toBe("overview.events.unhealthy");
  });

  it("rolls a whole crash-restart cycle into one line and hides its network churn", () => {
    const containerId = fakeId("vdc-demo-crasher-1");
    const now = 10_000_000;
    const cycle = (index: number) => {
      const base = now - index * 60_000;
      return [
        event({ name: "vdc-demo-crasher-1", actorId: containerId, action: "die", exitCode: 1, at: base }),
        event({ name: "vdc-demo_data", actorId: "network-id", type: "network", action: "disconnect", attributes: { container: containerId }, at: base - 300 }),
        event({ name: "vdc-demo-crasher-1", actorId: containerId, action: "start", at: base - 1_000 }),
        event({ name: "vdc-demo_data", actorId: "network-id", type: "network", action: "connect", attributes: { container: containerId }, at: base - 1_500 })
      ];
    };
    const events = [...cycle(0), ...cycle(1), ...cycle(2)];
    const feed = buildEventFeed(events);
    expect(feed).toHaveLength(1);
    expect(feed[0]!.kind).toBe("crash-restart");
    expect(feed[0]!.count).toBe(3);
    expect(feed[0]!.message).toEqual({
      key: "overview.events.crashRestartRepeated",
      params: { name: "vdc-demo-crasher-1", count: 3, code: 1 }
    });
  });

  it("keeps a standalone network event and a graceful stop", () => {
    const containerId = fakeId("c1");
    const now = 10_000_000;
    const feed = buildEventFeed([
      event({ name: "c1", actorId: containerId, action: "die", exitCode: 143, at: now }),
      event({ name: "other_data", actorId: "net", type: "network", action: "connect", attributes: { container: "unrelated" }, at: now - 10_000 }),
      event({ name: "vdc-demo_data", actorId: "net2", type: "network", action: "disconnect", attributes: { container: containerId }, at: now - 200 })
    ], (id) => (id === "unrelated" ? "lonely" : undefined));
    expect(feed.map((item) => item.message.key)).toEqual(["overview.events.died", "overview.events.networkConnected"]);
    expect(feed[1]!.message.params).toEqual({ name: "lonely", network: "other_data" });
  });
});

describe("overview page", () => {
  const buildScenario = async () => {
    const web = container("shop-web-1", { project: "shop", service: "web", status: "running", health: "healthy" });
    const cache = container("shop-cache-1", { project: "shop", service: "cache", status: "running", health: "healthy" });
    const crasher = container("shop-crasher-1", { project: "shop", service: "crasher", status: "restarting", restartCount: 3 });
    const sick = container("shop-sick-1", { project: "shop", service: "sick", status: "running", health: "unhealthy" });
    const old = container("old", { status: "exited", exitCode: 0 });
    const host = await openHost([web, cache, crasher, sick, old]);
    const now = Date.now();
    setStore(host, {
      stats: new Map<string, StatsSample[]>([
        [web.id, [sample(now - 4_000, 10, 200_000_000), sample(now, 25, 300_000_000)]],
        [cache.id, [sample(now, 5, 100_000_000)]]
      ]),
      events: [
        event({ name: crasher.name, action: "die", exitCode: 1, at: now - 1_000 }),
        event({ name: crasher.name, action: "die", exitCode: 1, at: now - 4_000 }),
        event({ name: web.name, action: "start", at: now - 10_000 })
      ]
    });
    setIncidents(host, [incident({ id: "inc-1", containerId: crasher.id, containerName: crasher.name, kind: "crash-loop", occurrences: 3 })]);
    act(() => {
      host.deck.gate.records.set([{
        id: "op-1", kind: "container", action: "restart", risk: "routine", target: cache.name, command: "docker restart shop-cache-1",
        actor: { kind: "agent", sessionId: "s1" }, reason: "refresh config", status: "waiting", requestedAt: now - 20_000,
        finishedAt: null, approvedBy: null, refusal: null, output: ""
      }]);
    });
    return host;
  };

  it("shows a quiet skeleton while Docker is still loading", () => {
    const host = createHost([]);
    hosts.push(host);
    renderOverview(host);
    expect(screen.getByRole("status").textContent).toContain("正在读取 Docker");
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("answers what is wrong, who uses resources and what just happened", async () => {
    const host = await buildScenario();
    renderOverview(host);

    expect(screen.getByText("运行中")).toBeTruthy();
    // Two danger containers with one over-lapping incident; the waiting approval on cache is not a problem.
    expect(screen.getByText("有问题").previousElementSibling?.textContent).toBe("2");
    expect(screen.getAllByText("shop-web-1").length).toBeGreaterThan(0);
    expect(screen.getByText("7.5%")).toBeTruthy();
    expect(screen.getByText("用了 0.30 / 4 核")).toBeTruthy();
    expect(screen.getByText("100% = 一个核心")).toBeTruthy();

    const attention = screen.getByRole("region", { name: "需要处理" });
    const rows = within(attention).getAllByRole("button");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain("shop-crasher-1");
    expect(rows[0]!.textContent).toContain("反复崩溃");
    expect(rows[0]!.textContent).toContain("×3");
    expect(rows[1]!.textContent).toContain("等待批准");
    expect(rows[2]!.textContent).toContain("shop-sick-1");

    await userEvent.click(rows[0]!);
    expect(host.ui.openWorkspaceView).toHaveBeenLastCalledWith("docker", { params: { tab: "agent", incident: "inc-1" } });
    await userEvent.click(rows[1]!);
    expect(host.ui.openWorkspaceView).toHaveBeenLastCalledWith("docker", { params: { tab: "agent", operation: "op-1" } });
    await userEvent.click(rows[2]!);
    expect(host.ui.openWorkspaceView).toHaveBeenLastCalledWith("docker", { params: { tab: "containers", container: "shop-sick-1" } });

    const events = screen.getByRole("region", { name: "最近事件" });
    const eventRows = within(events).getAllByRole("button");
    expect(eventRows).toHaveLength(2);
    expect(eventRows[0]!.textContent).toContain("shop-crasher-1 退出，退出码 1");
    expect(eventRows[0]!.textContent).toContain("×2");
    expect(eventRows[1]!.textContent).toContain("shop-web-1 启动");
    await userEvent.click(eventRows[1]!);
    expect(host.ui.openWorkspaceView).toHaveBeenLastCalledWith("docker", { params: { tab: "containers", container: "shop-web-1" } });

    const ranking = screen.getByRole("region", { name: "资源占用" });
    const webRow = within(ranking).getAllByRole("button").find((button) => button.textContent?.includes("shop-web-1") && button.textContent.includes("25%"));
    expect(webRow).toBeTruthy();
    await userEvent.click(webRow!);
    expect(host.ui.openWorkspaceView).toHaveBeenLastCalledWith("docker", { params: { tab: "containers", container: "shop-web-1" } });
  });

  it("says everything is fine in one quiet line when nothing needs attention", async () => {
    const web = container("web", { status: "running" });
    const host = await openHost([web]);
    setStore(host, { stats: new Map() });
    renderOverview(host);
    expect(screen.getByText("一切正常，没有需要处理的事。")).toBeTruthy();
    expect(screen.getAllByText("还没有采样数据").length).toBe(2);
  });
});

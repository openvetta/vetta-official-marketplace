import type { PluginCommandApi } from "@vetta-org/plugin-sdk";
import { vi } from "vitest";
import { parseSize } from "../domain/size-text";

export interface FakeContainer {
  id: string;
  name: string;
  status?: string;
  health?: "healthy" | "unhealthy" | "starting";
  healthOutput?: string;
  exitCode?: number;
  oomKilled?: boolean;
  restartCount?: number;
  image?: string;
  imageId?: string;
  project?: string;
  service?: string;
  workingDir?: string;
  dependsOn?: string;
  memoryLimit?: number;
  startedAt?: string;
  finishedAt?: string;
  ports?: Record<string, Array<{ HostIp: string; HostPort: string }> | null>;
  mounts?: Array<{ Type: string; Name?: string; Source: string; Destination: string; RW: boolean }>;
  networks?: string[];
  env?: string[];
  cpu?: string;
  memory?: string;
  /** Lines without a timestamp; the fake adds one per line. */
  logs?: string[];
  errorLogs?: string[];
}

export const id = (seed: string): string => [...seed].map((letter) => letter.charCodeAt(0).toString(16)).join("").padEnd(64, "0").slice(0, 64);

export function container(name: string, changes: Partial<FakeContainer> = {}): FakeContainer {
  return { id: id(name), name, status: "running", image: `${name}:latest`, imageId: `sha256:${id(name)}`, networks: ["bridge"], ...changes };
}

function inspect(item: FakeContainer): unknown {
  return {
    Id: item.id, Name: `/${item.name}`, Created: "2026-12-01T00:00:00Z",
    State: {
      Status: item.status, OOMKilled: item.oomKilled ?? false, ExitCode: item.exitCode ?? 0, Error: "", StartedAt: item.startedAt ?? "2026-12-29T00:00:00Z", FinishedAt: item.finishedAt ?? "0001-01-01T00:00:00Z",
      ...(item.health ? { Health: { Status: item.health, FailingStreak: item.health === "unhealthy" ? 3 : 0, Log: [{ End: "2026-12-29T01:00:00Z", ExitCode: item.health === "unhealthy" ? 1 : 0, Output: item.healthOutput ?? "" }] } } : {})
    },
    RestartCount: item.restartCount ?? 0, Image: item.imageId, ConfigImage: item.image, Tty: false, Path: "run", Args: [],
    Labels: item.project ? {
      "com.docker.compose.project": item.project, "com.docker.compose.service": item.service ?? item.name,
      "com.docker.compose.project.working_dir": item.workingDir ?? `/work/${item.project}`, "com.docker.compose.project.config_files": `${item.workingDir ?? `/work/${item.project}`}/compose.yml`,
      "com.docker.compose.depends_on": item.dependsOn ?? ""
    } : {},
    RestartPolicy: { Name: "unless-stopped" }, Memory: item.memoryLimit ?? 0, NanoCpus: 0, CpuQuota: 0, CpuPeriod: 0, Privileged: false, NetworkMode: item.networks?.[0] ?? "bridge",
    Mounts: item.mounts ?? [], Networks: Object.fromEntries((item.networks ?? []).map((name) => [name, { IPAddress: "10.0.0.2", Aliases: null }])), Ports: item.ports ?? {}
  };
}

const diskRows = (items: unknown[]): Array<Record<string, unknown>> => items.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
const textField = (row: Record<string, unknown>, key: string): string => (typeof row[key] === "string" ? row[key] : "");
const humanDisk = (bytes: number): string => `${Math.round(bytes)}B`;

/** Docker's command line over containers held in memory. Change `containers`, then `emit` what happened. */
export function createFakeDocker(initial: FakeContainer[] = []) {
  const state = {
    containers: initial,
    /** Set to make every call fail the way a stopped engine does. */
    down: false,
    engineId: "test-engine",
    disk: { Images: [] as unknown[], Containers: [] as unknown[], Volumes: [] as unknown[], BuildCache: [] as unknown[] },
    networks: [] as unknown[],
    /** Replies for other commands, by the start of the argument text. */
    replies: {} as Record<string, string | { stdout?: string; stderr?: string; exitCode?: number }>
  };
  let events: Array<{ at: number; line: string }> = [];
  const changes: string[][] = [];
  const reply = (stdout = "", stderr = "", exitCode = 0) => ({ stdout, stderr, exitCode });
  const lines = (values: unknown[]): string => values.map((value) => JSON.stringify(value)).join("\n");
  const stamp = (texts: string[] = []): string => texts.map((text, index) => `2026-12-29T01:00:${String(index % 60).padStart(2, "0")}.000000000Z ${text}`).join("\n");
  const find = (reference: string | undefined) => state.containers.find((item) => item.id === reference || item.name === reference);

  /** Non-verbose `docker system df --format json`, derived from the same state.disk rows as the verbose form. */
  function diskSummary(): string {
    const images = diskRows(state.disk.Images).map((row) => {
      const size = parseSize(textField(row, "Size"));
      const shared = parseSize(textField(row, "SharedSize"));
      const unique = parseSize(textField(row, "UniqueSize")) || Math.max(size - shared, 0);
      return { size, shared, unique, active: (Number.parseInt(textField(row, "Containers"), 10) || 0) > 0 };
    });
    const imageSize = images.reduce((sum, image) => sum + image.unique, 0) + images.reduce((max, image) => Math.max(max, image.shared), 0);
    const unusedImages = images.filter((image) => !image.active);
    const imageReclaimable = unusedImages.reduce((sum, image) => sum + image.unique, 0) + unusedImages.reduce((max, image) => Math.max(max, image.shared), 0);

    const containerRows = diskRows(state.disk.Containers).map((row) => {
      const item = find(textField(row, "ID"));
      const active = !item || !["created", "exited", "dead"].includes(item.status ?? "running");
      return { size: parseSize(textField(row, "Size")), active };
    });
    const containerSize = containerRows.reduce((sum, row) => sum + row.size, 0);
    const containerReclaimable = containerRows.reduce((sum, row) => sum + (row.active ? 0 : row.size), 0);

    const volumes = diskRows(state.disk.Volumes).map((row) => ({
      size: parseSize(textField(row, "Size")),
      anonymous: textField(row, "Labels").includes("com.docker.volume.anonymous"),
      links: Number.parseInt(textField(row, "Links"), 10) || 0
    }));
    const volumeSize = volumes.reduce((sum, volume) => sum + volume.size, 0);
    const volumeReclaimable = volumes.reduce((sum, volume) => sum + (volume.anonymous && volume.links === 0 ? volume.size : 0), 0);

    const cache = diskRows(state.disk.BuildCache).map((row) => {
      const type = textField(row, "CacheType") || "regular";
      return { size: parseSize(textField(row, "Size")), shared: textField(row, "Shared") === "true", inUse: textField(row, "InUse") === "true", type };
    });
    const cacheSize = cache.reduce((sum, entry) => sum + (entry.shared ? 0 : entry.size), 0);
    const cacheReclaimable = cache.reduce((sum, entry) => sum + (!entry.shared && !entry.inUse && entry.type !== "internal" && entry.type !== "frontend" ? entry.size : 0), 0);

    return [
      { Active: String(images.filter((image) => image.active).length), Reclaimable: humanDisk(imageReclaimable), Size: humanDisk(imageSize), TotalCount: String(images.length), Type: "Images" },
      { Active: String(containerRows.filter((row) => row.active).length), Reclaimable: humanDisk(containerReclaimable), Size: humanDisk(containerSize), TotalCount: String(containerRows.length), Type: "Containers" },
      { Active: String(volumes.filter((volume) => volume.links > 0).length), Reclaimable: humanDisk(volumeReclaimable), Size: humanDisk(volumeSize), TotalCount: String(volumes.length), Type: "Local Volumes" },
      { Active: String(cache.filter((entry) => entry.inUse).length), Reclaimable: humanDisk(cacheReclaimable), Size: humanDisk(cacheSize), TotalCount: String(cache.length), Type: "Build Cache" }
    ].map((row) => JSON.stringify(row)).join("\n");
  }

  function answer(args: string[]) {
    if (args[0] === "--context") args = args.slice(2);
    if (state.down) return reply("", "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?", 1);
    const text = args.join(" ");
    const custom = Object.entries(state.replies).find(([prefix]) => text.startsWith(prefix));
    if (custom) return typeof custom[1] === "string" ? reply(custom[1]) : reply(custom[1].stdout, custom[1].stderr, custom[1].exitCode);
    if (args[0] === "info") return reply(JSON.stringify({ ID: state.engineId, Name: "test", OperatingSystem: "Test Engine", ServerVersion: "28.0.0", Architecture: "aarch64", KernelVersion: "6", NCPU: 8, MemTotal: 16e9, Driver: "overlay2", DockerRootDir: "/var/lib/docker" }));
    if (args[0] === "ps") return reply(state.containers.map((item) => item.id).join("\n"));
    if (text.startsWith("container inspect --format {{json .Config.Env}}")) return reply(JSON.stringify(find(args.at(-1))?.env ?? []));
    if (text.startsWith("container inspect")) return reply(lines(state.containers.filter((item) => args.includes(item.id)).map(inspect)));
    if (args[0] === "stats") return reply(lines(state.containers.filter((item) => item.status === "running").map((item) => ({ ID: item.id.slice(0, 12), CPUPerc: item.cpu ?? "1.50%", MemUsage: item.memory ?? "100MiB / 1GiB", NetIO: "1kB / 2kB", BlockIO: "0B / 0B", PIDs: "3" }))));
    if (args[0] === "events") {
      const since = Number(args[2]) * 1000; const until = Number(args[4]) * 1000;
      return reply(events.filter((event) => event.at >= since && event.at <= until).map((event) => event.line).join("\n"));
    }
    if (args[0] === "logs") return reply(stamp(find(args.at(-1))?.logs), stamp(find(args.at(-1))?.errorLogs));
    if (args[0] === "top") return reply("PID USER TIME COMMAND\n1 root 0:01 run --flag");
    if (text.startsWith("container diff")) return reply("C /etc\nA /etc/new");
    if (text.startsWith("context ls")) return reply(lines([{ Name: "default", Current: true, DockerEndpoint: "unix:///x" }, { Name: "remote", Current: false, DockerEndpoint: "ssh://x" }]));
    if (text.startsWith("network ls")) return reply(state.networks.map((_network, index) => String(index)).join("\n"));
    if (text.startsWith("network inspect")) return reply(JSON.stringify(state.networks));
    if (text.startsWith("system df")) return reply(args.includes("--verbose") ? JSON.stringify(state.disk) : diskSummary());
    changes.push(args);
    return reply("done");
  }

  const command = {
    run: vi.fn(async (_file: string, args: string[] = []) => answer(args)),
    spawn: vi.fn(async (_file: string, args: string[] = []) => {
      const result = answer(args);
      return {
        spawnId: "1", pid: 1, stop: async () => {}, onExit: () => ({ dispose() {} }),
        status: async () => ({ running: false, pid: 1, exit: { exitCode: result.exitCode, signal: null }, recentOutput: `${result.stdout}${result.stderr}` })
      };
    }),
    appIcon: async () => null
  } as unknown as PluginCommandApi;

  return {
    state, command,
    /** Every changing command that ran, without `docker` and `--context`. */
    changes,
    emit: (action: string, item: FakeContainer, attributes: Record<string, string> = {}, at = Date.now()) => {
      events.push({ at, line: JSON.stringify({ Type: "container", Action: action, Actor: { ID: item.id, Attributes: { name: item.name, image: item.image ?? "", ...attributes } }, time: Math.floor(at / 1000), timeNano: at * 1e6 }) });
    },
    clearEvents: () => { events = []; }
  };
}
export type FakeDocker = ReturnType<typeof createFakeDocker>;

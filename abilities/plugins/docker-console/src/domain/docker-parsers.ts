import { z } from "zod";
import type {
  BuildCacheEntry, ComposeIdentity, ContainerState, ContainerSummary, DiskTotals, DiskUsage, DockerContext, DockerEvent, EngineInfo,
  HealthState, ImageSummary, LogLevel, LogLine, NetworkSummary, PortBinding, StatsSample, VolumeSummary
} from "./docker-types";
import { COMPOSE_PROJECT_NAME, COMPOSE_SERVICE_NAME } from "./docker-types";
import { parsePercent, parseSize, parseSizePair } from "./size-text";

const nullableRecord = <T extends z.ZodType>(value: T) => z.record(z.string(), value).nullish().transform((record) => record ?? {});
const nullableList = <T extends z.ZodType>(value: T) => z.array(value).nullish().transform((list) => list ?? []);

/** Exactly the inspect fields the plugin uses. `Config.Env` is left out so secrets never sit in the store. */
export const CONTAINER_TEMPLATE = `{${[
  `"Id":{{json .Id}}`, `"Name":{{json .Name}}`, `"Created":{{json .Created}}`, `"State":{{json .State}}`, `"RestartCount":{{json .RestartCount}}`,
  `"Image":{{json .Image}}`, `"ConfigImage":{{json .Config.Image}}`, `"Labels":{{json .Config.Labels}}`, `"Tty":{{json .Config.Tty}}`,
  `"Path":{{json .Path}}`, `"Args":{{json .Args}}`, `"RestartPolicy":{{json .HostConfig.RestartPolicy}}`, `"Memory":{{json .HostConfig.Memory}}`,
  `"NanoCpus":{{json .HostConfig.NanoCpus}}`, `"CpuQuota":{{json .HostConfig.CpuQuota}}`, `"CpuPeriod":{{json .HostConfig.CpuPeriod}}`,
  `"Privileged":{{json .HostConfig.Privileged}}`, `"NetworkMode":{{json .HostConfig.NetworkMode}}`, `"Mounts":{{json .Mounts}}`,
  `"Networks":{{json .NetworkSettings.Networks}}`, `"Ports":{{json .NetworkSettings.Ports}}`
].join(",")}}`;

const containerSchema = z.object({
  Id: z.string(),
  Name: z.string(),
  Created: z.string(),
  State: z.object({
    Status: z.string(),
    OOMKilled: z.boolean().default(false),
    ExitCode: z.number().default(0),
    Error: z.string().default(""),
    StartedAt: z.string().default(""),
    FinishedAt: z.string().default(""),
    Health: z.object({
      Status: z.string(),
      FailingStreak: z.number().default(0),
      Log: nullableList(z.object({ End: z.string(), ExitCode: z.number(), Output: z.string().default("") }))
    }).nullish()
  }),
  RestartCount: z.number().default(0),
  Image: z.string(),
  ConfigImage: z.string().default(""),
  Labels: nullableRecord(z.string()),
  Tty: z.boolean().default(false),
  Path: z.string().default(""),
  Args: nullableList(z.string()),
  RestartPolicy: z.object({ Name: z.string().default("no") }).nullish(),
  Memory: z.number().nullish(),
  NanoCpus: z.number().nullish(),
  CpuQuota: z.number().nullish(),
  CpuPeriod: z.number().nullish(),
  Privileged: z.boolean().nullish(),
  NetworkMode: z.string().default(""),
  Mounts: nullableList(z.object({
    Type: z.string(), Name: z.string().optional(), Source: z.string().default(""), Destination: z.string(), RW: z.boolean().default(true)
  })),
  Networks: nullableRecord(z.object({ IPAddress: z.string().default(""), Aliases: nullableList(z.string()) })),
  Ports: nullableRecord(nullableList(z.object({ HostIp: z.string().default(""), HostPort: z.string().default("") })))
});

const statsSchema = z.object({
  ID: z.string(), CPUPerc: z.string(), MemUsage: z.string(), NetIO: z.string(), BlockIO: z.string(), PIDs: z.string()
});

const eventSchema = z.object({
  Type: z.string(),
  Action: z.string(),
  Actor: z.object({ ID: z.string().default(""), Attributes: nullableRecord(z.string()) }),
  time: z.number().default(0),
  timeNano: z.number().default(0)
});

const infoSchema = z.object({
  ID: z.string().default(""),
  Name: z.string().default(""), OperatingSystem: z.string().default(""), ServerVersion: z.string().default(""), Architecture: z.string().default(""),
  KernelVersion: z.string().default(""), NCPU: z.number().default(0), MemTotal: z.number().default(0), Driver: z.string().default(""),
  DockerRootDir: z.string().default("")
});

const contextSchema = z.object({
  Name: z.string(), Description: z.string().default(""), DockerEndpoint: z.string().default(""), Current: z.boolean().default(false)
});

const networkSchema = z.object({
  Id: z.string(), Name: z.string(), Driver: z.string().default(""), Scope: z.string().default(""), Internal: z.boolean().default(false),
  IPAM: z.object({ Config: nullableList(z.object({ Subnet: z.string().optional() })) }).nullish(),
  Labels: nullableRecord(z.string()),
  Containers: nullableRecord(z.unknown())
});

const diskSchema = z.object({
  Images: nullableList(z.object({
    ID: z.string(), Repository: z.string(), Tag: z.string(), CreatedAt: z.string(), Size: z.string(), SharedSize: z.string(), UniqueSize: z.string(), Containers: z.string()
  })),
  Containers: nullableList(z.object({ ID: z.string(), Size: z.string() })),
  Volumes: nullableList(z.object({ Name: z.string(), Driver: z.string(), Mountpoint: z.string(), Labels: z.string().default(""), Links: z.string(), Size: z.string() })),
  BuildCache: nullableList(z.object({ ID: z.string(), CacheType: z.string().default("regular"), Description: z.string(), Size: z.string(), InUse: z.string(), Shared: z.string(), LastUsedAt: z.string() }))
});

const dfRowSchema = z.object({
  Type: z.string(),
  Size: z.string().default(""),
  Reclaimable: z.string().default("")
});

const DF_KEYS: Record<string, keyof DiskTotals> = {
  "Images": "images",
  "Containers": "containers",
  "Local Volumes": "volumes",
  "Build Cache": "buildCache"
};

export function parseJsonLines(text: string): unknown[] {
  return text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as unknown);
}

const listLabel = (value: string | undefined): string[] => (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);

function composeIdentity(labels: Record<string, string>): ComposeIdentity | null {
  const project = labels["com.docker.compose.project"];
  const service = labels["com.docker.compose.service"];
  if (!project || !service || !COMPOSE_PROJECT_NAME.test(project) || !COMPOSE_SERVICE_NAME.test(service)) return null;
  return {
    project,
    service,
    workingDir: labels["com.docker.compose.project.working_dir"] || null,
    configFiles: listLabel(labels["com.docker.compose.project.config_files"]),
    environmentFiles: listLabel(labels["com.docker.compose.project.environment_file"]),
    dependsOn: listLabel(labels["com.docker.compose.depends_on"]).map((item) => item.split(":")[0]!)
  };
}

/** Docker writes year 1 for "never". */
const optionalTime = (value: string): string | null => (value && !value.startsWith("0001-") ? value : null);

function portBindings(ports: Record<string, Array<{ HostIp: string; HostPort: string }>>): PortBinding[] {
  return Object.entries(ports).flatMap(([key, bindings]): PortBinding[] => {
    const [port, protocol = "tcp"] = key.split("/");
    const base = { containerPort: Number(port), protocol };
    if (!bindings.length) return [{ ...base, hostPort: null, hostIp: null }];
    // Docker lists 0.0.0.0 and :: separately for the same published port.
    const byPort = new Map(bindings.map((binding) => [binding.HostPort, binding] as const));
    return [...byPort.values()].map((binding) => ({ ...base, hostPort: Number(binding.HostPort) || null, hostIp: binding.HostIp || null }));
  }).sort((left, right) => left.containerPort - right.containerPort);
}

const HEALTH_STATES = new Set(["healthy", "unhealthy", "starting"]);

export function parseContainer(value: unknown): ContainerSummary {
  const raw = containerSchema.parse(value);
  const health = raw.State.Health;
  return {
    id: raw.Id,
    name: raw.Name.replace(/^\//u, ""),
    image: raw.ConfigImage,
    imageId: raw.Image,
    command: [raw.Path, ...raw.Args].filter(Boolean).join(" "),
    createdAt: raw.Created,
    state: raw.State.Status as ContainerState,
    health: health && HEALTH_STATES.has(health.Status) ? (health.Status as HealthState) : null,
    healthLog: (health?.Log ?? []).map((entry) => ({ finishedAt: entry.End, exitCode: entry.ExitCode, output: entry.Output.trim() })),
    healthFailingStreak: health?.FailingStreak ?? 0,
    exitCode: raw.State.ExitCode,
    oomKilled: raw.State.OOMKilled,
    error: raw.State.Error,
    startedAt: optionalTime(raw.State.StartedAt),
    finishedAt: optionalTime(raw.State.FinishedAt),
    restartCount: raw.RestartCount,
    restartPolicy: raw.RestartPolicy?.Name || "no",
    memoryLimitBytes: raw.Memory ?? 0,
    cpuLimit: raw.NanoCpus ? raw.NanoCpus / 1e9 : raw.CpuQuota && raw.CpuQuota > 0 ? raw.CpuQuota / (raw.CpuPeriod || 100_000) : 0,
    privileged: raw.Privileged ?? false,
    networkMode: raw.NetworkMode,
    tty: raw.Tty,
    ports: portBindings(raw.Ports),
    mounts: raw.Mounts.map((mount) => ({ type: mount.Type, name: mount.Name ?? null, source: mount.Source, destination: mount.Destination, readOnly: !mount.RW })),
    networks: Object.entries(raw.Networks).map(([name, network]) => ({ name, ipAddress: network.IPAddress || null, aliases: network.Aliases })),
    labels: raw.Labels,
    compose: composeIdentity(raw.Labels)
  };
}

export function parseStats(value: unknown, at: number): { id: string; sample: StatsSample } {
  const raw = statsSchema.parse(value);
  const [memoryBytes, memoryLimitBytes] = parseSizePair(raw.MemUsage);
  const [networkRxBytes, networkTxBytes] = parseSizePair(raw.NetIO);
  const [blockReadBytes, blockWriteBytes] = parseSizePair(raw.BlockIO);
  return {
    id: raw.ID,
    sample: {
      at, cpuPercent: parsePercent(raw.CPUPerc), memoryBytes, memoryLimitBytes, networkRxBytes, networkTxBytes, blockReadBytes, blockWriteBytes,
      pids: Number(raw.PIDs) || 0
    }
  };
}

export function parseEvent(value: unknown): DockerEvent {
  const raw = eventSchema.parse(value);
  const separator = raw.Action.indexOf(":");
  const attributes = raw.Actor.Attributes;
  const exitCode = Number(attributes.exitCode);
  return {
    key: `${raw.timeNano}:${raw.Type}:${raw.Action}:${raw.Actor.ID}`,
    at: raw.timeNano ? raw.timeNano / 1e6 : raw.time * 1000,
    type: raw.Type,
    action: separator < 0 ? raw.Action : raw.Action.slice(0, separator),
    detail: separator < 0 ? null : raw.Action.slice(separator + 1).trim(),
    actorId: raw.Actor.ID,
    name: attributes.name ?? raw.Actor.ID,
    image: attributes.image ?? null,
    exitCode: attributes.exitCode !== undefined && Number.isFinite(exitCode) ? exitCode : null,
    signal: attributes.signal ?? null,
    attributes
  };
}

export function parseEngine(value: unknown): EngineInfo {
  const raw = infoSchema.parse(value);
  const id = raw.ID || [raw.Name, raw.DockerRootDir, raw.OperatingSystem].join("|");
  return {
    id, name: raw.Name, operatingSystem: raw.OperatingSystem, serverVersion: raw.ServerVersion, architecture: raw.Architecture, kernelVersion: raw.KernelVersion,
    cpus: raw.NCPU, memoryBytes: raw.MemTotal, storageDriver: raw.Driver, rootDir: raw.DockerRootDir
  };
}

export function parseContext(value: unknown): DockerContext {
  const raw = contextSchema.parse(value);
  return { name: raw.Name, description: raw.Description, endpoint: raw.DockerEndpoint, current: raw.Current };
}

export function parseNetworks(value: unknown): NetworkSummary[] {
  return z.array(networkSchema).parse(value).map((raw) => ({
    id: raw.Id, name: raw.Name, driver: raw.Driver, scope: raw.Scope, internal: raw.Internal,
    subnets: (raw.IPAM?.Config ?? []).flatMap((config) => (config.Subnet ? [config.Subnet] : [])),
    composeProject: raw.Labels["com.docker.compose.project"] ?? null,
    builtin: ["bridge", "host", "none"].includes(raw.Name),
    containerIds: Object.keys(raw.Containers)
  }));
}

const named = (value: string): string | null => (value && value !== "<none>" ? value : null);
const count = (value: string): number => Number.parseInt(value, 10) || 0;

/** Totals from `docker system df --format json`: one JSON row per kind, reclaimable like `21.92GB (58%)`. */
export function parseDiskTotals(value: unknown): DiskTotals {
  const totals: DiskTotals = {
    images: { sizeBytes: 0, reclaimableBytes: 0 },
    containers: { sizeBytes: 0, reclaimableBytes: 0 },
    volumes: { sizeBytes: 0, reclaimableBytes: 0 },
    buildCache: { sizeBytes: 0, reclaimableBytes: 0 }
  };
  if (!Array.isArray(value)) return totals;
  for (const row of z.array(dfRowSchema).parse(value)) {
    const key = DF_KEYS[row.Type];
    if (!key) continue;
    totals[key] = { sizeBytes: parseSize(row.Size), reclaimableBytes: parseSize(row.Reclaimable) };
  }
  return totals;
}

export function parseDiskUsage(value: unknown, totalsValue: unknown = []): DiskUsage {
  const raw = diskSchema.parse(value);
  return {
    images: raw.Images.map((image): ImageSummary => ({
      id: image.ID, repository: named(image.Repository), tag: named(image.Tag), createdAt: image.CreatedAt, sizeBytes: parseSize(image.Size),
      sharedBytes: parseSize(image.SharedSize), uniqueBytes: parseSize(image.UniqueSize), containers: count(image.Containers)
    })),
    volumes: raw.Volumes.map((volume): VolumeSummary => ({
      name: volume.Name, driver: volume.Driver, mountpoint: volume.Mountpoint, anonymous: volume.Labels.includes("com.docker.volume.anonymous"),
      composeProject: /(?:^|,)com\.docker\.compose\.project=([^,]+)/u.exec(volume.Labels)?.[1] ?? null, sizeBytes: parseSize(volume.Size), links: count(volume.Links)
    })),
    buildCache: raw.BuildCache.map((entry): BuildCacheEntry => ({
      id: entry.ID, type: entry.CacheType, description: entry.Description, sizeBytes: parseSize(entry.Size), inUse: entry.InUse === "true", shared: entry.Shared === "true", lastUsedAt: entry.LastUsedAt
    })),
    containerBytes: Object.fromEntries(raw.Containers.map((container) => [container.ID, parseSize(container.Size)])),
    totals: parseDiskTotals(totalsValue)
  };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes are exactly what this strips.
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/gu;

export function logLevel(text: string): LogLevel | null {
  const head = text.slice(0, 240);
  const json = /"(?:level|severity|lvl)"\s*:\s*"?(\w+)/iu.exec(head)?.[1] ?? /\blevel=(\w+)/iu.exec(head)?.[1];
  const word = (json ?? /\b(FATAL|PANIC|CRITICAL|ERROR|ERR|WARNING|WARN|INFO|NOTICE|DEBUG|TRACE)\b/u.exec(head)?.[1] ?? /(?:^|[\s[(])(fatal|panic|error|warn(?:ing)?|info|debug)(?=[\]):\s])/iu.exec(head)?.[1])?.toLowerCase();
  if (!word) return /^\s*(?:Traceback \(most recent call last\)|Uncaught|Unhandled|[\w.]*(?:Error|Exception)\b)/u.test(head) ? "error" : null;
  if (/^(fatal|panic|critical|error|err|50|60)$/u.test(word)) return "error";
  if (/^(warning|warn|40)$/u.test(word)) return "warn";
  if (/^(debug|trace|10|20)$/u.test(word)) return "debug";
  return /^(info|notice|30)$/u.test(word) ? "info" : null;
}

function streamLines(text: string, stream: LogLine["stream"]): LogLine[] {
  return text.split("\n").flatMap((line): LogLine[] => {
    if (!line) return [];
    const match = /^(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)) ?(.*)$/su.exec(line);
    if (!match) return [];
    const plain = match[2]!.replace(ANSI, "").replace(/\r$/u, "");
    // A progress bar redraws one line with carriage returns; only its last state is worth showing.
    const content = plain.slice(plain.lastIndexOf("\r") + 1);
    return [{ timestamp: match[1]!, stream, text: content, level: logLevel(content) }];
  });
}

/** Docker sends the two streams separately; put them back in time order. */
export function parseLogs(stdout: string, stderr: string): LogLine[] {
  const lines = [...streamLines(stdout, "stdout"), ...streamLines(stderr, "stderr")];
  const sortKey = (line: LogLine): string => line.timestamp.replace(/(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/u, (_match, fraction: string | undefined) => `.${(fraction ?? "").padEnd(9, "0")}`);
  return lines.map((line, index) => ({ line, index, key: sortKey(line) }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : left.index - right.index))
    .map(({ line }) => line);
}

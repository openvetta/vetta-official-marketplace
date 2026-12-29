export type ContainerState = "created" | "running" | "paused" | "restarting" | "removing" | "exited" | "dead";
export type HealthState = "healthy" | "unhealthy" | "starting";

/** Compose project and service names accepted by Docker Compose. */
export const COMPOSE_PROJECT_NAME = /^[a-z0-9][a-z0-9_-]*$/u;
export const COMPOSE_SERVICE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u;

export interface PortBinding {
  containerPort: number;
  protocol: string;
  /** Null when the port is exposed but not published. */
  hostPort: number | null;
  hostIp: string | null;
}

export interface ContainerMount {
  type: string;
  /** Volume name, for `volume` mounts. */
  name: string | null;
  source: string;
  destination: string;
  readOnly: boolean;
}

export interface ContainerNetwork {
  name: string;
  ipAddress: string | null;
  aliases: string[];
}

export interface HealthCheckResult {
  finishedAt: string;
  exitCode: number;
  output: string;
}

export interface ComposeIdentity {
  project: string;
  service: string;
  workingDir: string | null;
  configFiles: string[];
  environmentFiles: string[];
  dependsOn: string[];
}

/** Everything known about a container except its environment, which can hold secrets and is read on demand. */
export interface ContainerSummary {
  id: string;
  name: string;
  image: string;
  imageId: string;
  command: string;
  createdAt: string;
  state: ContainerState;
  health: HealthState | null;
  healthLog: HealthCheckResult[];
  healthFailingStreak: number;
  exitCode: number;
  oomKilled: boolean;
  error: string;
  startedAt: string | null;
  finishedAt: string | null;
  restartCount: number;
  restartPolicy: string;
  /** 0 means unlimited. */
  memoryLimitBytes: number;
  /** 0 means unlimited. */
  cpuLimit: number;
  privileged: boolean;
  networkMode: string;
  tty: boolean;
  ports: PortBinding[];
  mounts: ContainerMount[];
  networks: ContainerNetwork[];
  labels: Record<string, string>;
  compose: ComposeIdentity | null;
}

export interface ComposeProject {
  name: string;
  workingDir: string | null;
  configFiles: string[];
  environmentFiles: string[];
  containers: ContainerSummary[];
}

export interface StatsSample {
  at: number;
  /** 100 = one full core. */
  cpuPercent: number;
  memoryBytes: number;
  memoryLimitBytes: number;
  networkRxBytes: number;
  networkTxBytes: number;
  blockReadBytes: number;
  blockWriteBytes: number;
  pids: number;
}

export interface DockerEvent {
  key: string;
  at: number;
  type: string;
  /** e.g. `die`, `oom`, `start`, `health_status`. */
  action: string;
  /** Text after the colon of a compound action, e.g. `unhealthy`. */
  detail: string | null;
  actorId: string;
  name: string;
  image: string | null;
  exitCode: number | null;
  signal: string | null;
  attributes: Record<string, string>;
}

export interface EngineInfo {
  id: string;
  name: string;
  operatingSystem: string;
  serverVersion: string;
  architecture: string;
  kernelVersion: string;
  cpus: number;
  memoryBytes: number;
  storageDriver: string;
  rootDir: string;
}

export interface DockerContext {
  name: string;
  description: string;
  endpoint: string;
  current: boolean;
}

export type LogLevel = "error" | "warn" | "info" | "debug";

export interface LogLine {
  /** RFC 3339 with nanoseconds, exactly as Docker wrote it; usable as `since`. */
  timestamp: string;
  stream: "stdout" | "stderr";
  text: string;
  level: LogLevel | null;
}

export interface ProcessRow {
  pid: string;
  user: string;
  time: string;
  command: string;
}

export interface FilesystemChange {
  kind: "added" | "changed" | "deleted";
  path: string;
}

export interface EnvironmentVariable {
  name: string;
  value: string;
  sensitive: boolean;
}

export interface ImageSummary {
  id: string;
  repository: string | null;
  tag: string | null;
  createdAt: string;
  sizeBytes: number;
  sharedBytes: number;
  uniqueBytes: number;
  containers: number;
}

export interface VolumeSummary {
  name: string;
  driver: string;
  mountpoint: string;
  anonymous: boolean;
  composeProject: string | null;
  sizeBytes: number;
  /** Containers that reference it, running or not. */
  links: number;
}

export interface BuildCacheEntry {
  id: string;
  /** BuildKit record type, e.g. `regular`, `source.local`, `internal`, `frontend`. */
  type: string;
  description: string;
  sizeBytes: number;
  inUse: boolean;
  shared: boolean;
  lastUsedAt: string;
}

export interface NetworkSummary {
  id: string;
  name: string;
  driver: string;
  scope: string;
  internal: boolean;
  subnets: string[];
  composeProject: string | null;
  /** bridge, host and none, which Docker itself owns. */
  builtin: boolean;
  /** Running containers only: Docker does not list stopped ones here. */
  containerIds: string[];
}

export interface DiskTotal {
  sizeBytes: number;
  reclaimableBytes: number;
}

export interface DiskTotals {
  images: DiskTotal;
  containers: DiskTotal;
  volumes: DiskTotal;
  buildCache: DiskTotal;
}

export interface DiskUsage {
  images: ImageSummary[];
  volumes: VolumeSummary[];
  buildCache: BuildCacheEntry[];
  /** Writable-layer size by container id. */
  containerBytes: Record<string, number>;
  /** Deduplicated totals from `docker system df`, by kind. */
  totals: DiskTotals;
}

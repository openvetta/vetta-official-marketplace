import { REDACTED, isSensitiveVariable, redactText } from "./redaction";
import type { ContainerSummary } from "./docker-types";
import { COMPOSE_PROJECT_NAME, COMPOSE_SERVICE_NAME } from "./docker-types";

export interface ContainerRef {
  id: string;
  name: string;
}

export interface ComposeTarget {
  name: string;
  workingDir: string | null;
  configFiles: string[];
  environmentFiles: string[];
}

export type ContainerAction = "start" | "stop" | "restart" | "pause" | "unpause" | "kill";
export type ComposeAction = "start" | "stop" | "restart" | "up" | "pull" | "build" | "down";
export type PruneTarget = "containers" | "dangling-images" | "unused-images" | "anonymous-volumes" | "networks" | "build-cache";
export type RestartPolicy = "no" | "on-failure" | "unless-stopped" | "always";

export interface RunSpec {
  image: string;
  name?: string;
  /** `[ip:]hostPort:containerPort[/protocol]` */
  ports?: string[];
  environment?: Record<string, string>;
  /** `volume-or-path:/container/path[:ro]` */
  volumes?: string[];
  network?: string;
  restart?: RestartPolicy;
  memoryBytes?: number;
  command?: string[];
}

/** Every change the plugin can make to Docker. Nothing else writes. */
export type DockerOperation =
  | { kind: "container"; action: ContainerAction; container: ContainerRef }
  | { kind: "remove-container"; container: ContainerRef; force: boolean; anonymousVolumes: boolean }
  | { kind: "update-container"; container: ContainerRef; memoryBytes?: number; cpus?: number; restart?: RestartPolicy }
  | { kind: "exec"; container: ContainerRef; script: string }
  | { kind: "compose"; action: ComposeAction; project: ComposeTarget; services: string[]; removeVolumes?: boolean }
  | { kind: "pull-image"; reference: string }
  | { kind: "remove-image"; id: string; reference: string; force: boolean }
  | { kind: "remove-volume"; name: string }
  | { kind: "remove-network"; name: string }
  | { kind: "prune"; target: PruneTarget }
  | { kind: "run"; spec: RunSpec };

/**
 * - `routine`: undone by the opposite action, no data lost.
 * - `change`: changes what runs or its limits.
 * - `open-ended`: runs whatever it is given, so its effect cannot be judged up front.
 * - `destructive`: deletes something Docker cannot bring back.
 */
export type OperationRisk = "routine" | "change" | "open-ended" | "destructive";

export function operationRisk(operation: DockerOperation): OperationRisk {
  switch (operation.kind) {
    case "container": return operation.action === "kill" ? "change" : "routine";
    case "compose":
      if (operation.action === "down") return "destructive";
      if (operation.action === "start" || operation.action === "stop" || operation.action === "restart") return "routine";
      // up/build run whatever the compose file contains, so their effect cannot be judged up front.
      if (operation.action === "up" || operation.action === "build") return "open-ended";
      return "change";
    case "update-container":
    case "pull-image": return "change";
    case "exec":
    case "run": return "open-ended";
    default: return "destructive";
  }
}

/** Pulls, builds and Compose runs can outlast the host's two-minute limit for a plain command. */
export function isLongRunning(operation: DockerOperation): boolean {
  if (operation.kind === "remove-container") return true;
  if (operation.kind === "container") return operation.action === "stop" || operation.action === "restart";
  return operation.kind === "pull-image" || operation.kind === "run" || operation.kind === "exec" || operation.kind === "compose" || operation.kind === "prune";
}

/** A Compose target derived from containers, or why it cannot be trusted. */
export function composeTarget(containers: readonly ContainerSummary[], project: string): ComposeTarget | "missing" | "conflict" {
  const sameList = (left: readonly string[], right: readonly string[]): boolean => left.length === right.length && left.every((value, index) => value === right[index]);
  if (!COMPOSE_PROJECT_NAME.test(project)) return "missing";
  const members = containers.filter((container) => container.compose?.project === project).sort((left, right) => left.name.localeCompare(right.name));
  if (!members.length) return "missing";
  const first = members[0]!.compose!;
  const conflict = members.some((container) => {
    const identity = container.compose!;
    return identity.workingDir !== first.workingDir
      || !sameList(identity.configFiles, first.configFiles)
      || !sameList(identity.environmentFiles, first.environmentFiles);
  });
  if (conflict) return "conflict";
  return { name: project, workingDir: first.workingDir, configFiles: [...first.configFiles], environmentFiles: [...first.environmentFiles] };
}

/** Container ids an operation touches, resolved against Compose membership by the caller. */
export function operationTarget(operation: DockerOperation): string {
  switch (operation.kind) {
    case "container":
    case "remove-container":
    case "update-container":
    case "exec": return operation.container.name;
    case "compose": return operation.services.length ? operation.services.map((service) => `${operation.project.name}/${service}`).join(", ") : operation.project.name;
    case "pull-image":
    case "remove-image": return operation.reference;
    case "remove-volume":
    case "remove-network": return operation.name;
    case "prune": return operation.target;
    case "run": return operation.spec.name ?? operation.spec.image;
  }
}

const PRUNE_ARGS: Record<PruneTarget, string[]> = {
  "containers": ["container", "prune", "--force"],
  "dangling-images": ["image", "prune", "--force"],
  "unused-images": ["image", "prune", "--all", "--force"],
  "anonymous-volumes": ["volume", "prune", "--force"],
  "networks": ["network", "prune", "--force"],
  "build-cache": ["builder", "prune", "--force"]
};

/** A value in option position that starts with a dash would be read as a flag. */
function positional(value: string, what: string): string {
  const text = value.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this rejects.
  if (!text || text.startsWith("-") || /[\u0000-\u001f]/u.test(text)) throw new Error(`Invalid ${what}: ${JSON.stringify(value)}`);
  return text;
}

function isAbsolutePath(text: string): boolean {
  if (text.startsWith("/")) return true;
  if (text.length < 3) return false;
  const code = text.charCodeAt(0);
  const driveLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  return driveLetter && text[1] === ":" && (text[2] === "\\" || text[2] === "/");
}

/** An absolute POSIX path or Windows drive path. */
function absolutePath(value: string, what: string): string {
  const text = positional(value, what);
  if (!isAbsolutePath(text)) throw new Error(`Invalid ${what}: ${JSON.stringify(value)}`);
  return text;
}

function composeArgs(project: ComposeTarget): string[] {
  const name = composeName(project.name, "project", COMPOSE_PROJECT_NAME);
  return [
    "compose", "--project-name", name,
    ...(project.workingDir ? ["--project-directory", absolutePath(project.workingDir, "project directory")] : []),
    ...project.configFiles.flatMap((file) => ["--file", absolutePath(file, "compose file")]),
    ...project.environmentFiles.flatMap((file) => ["--env-file", absolutePath(file, "env file")])
  ];
}

function composeName(value: string, what: string, pattern: RegExp): string {
  const text = positional(value, what);
  if (!pattern.test(text)) throw new Error(`Invalid ${what}: ${JSON.stringify(value)}`);
  return text;
}

function limitArgs(memoryBytes: number | undefined, cpus: number | undefined, restart: RestartPolicy | undefined): string[] {
  if (memoryBytes !== undefined && !(Number.isSafeInteger(memoryBytes) && memoryBytes >= 6 * 1024 * 1024)) throw new Error("Memory limit must be at least 6 MB");
  if (cpus !== undefined && !(Number.isFinite(cpus) && cpus > 0)) throw new Error("CPU limit must be positive");
  return [
    // Swap has to move with memory, otherwise Docker refuses a limit above the current swap limit.
    ...(memoryBytes === undefined ? [] : ["--memory", String(memoryBytes), "--memory-swap", String(memoryBytes * 2)]),
    ...(cpus === undefined ? [] : ["--cpus", String(cpus)]),
    ...(restart === undefined ? [] : ["--restart", restart])
  ];
}

function runArgs(spec: RunSpec, showSecrets: boolean): string[] {
  return [
    "run", "--detach",
    ...(spec.name ? ["--name", positional(spec.name, "name")] : []),
    ...(spec.ports ?? []).flatMap((port) => ["--publish", positional(port, "port")]),
    ...Object.entries(spec.environment ?? {}).flatMap(([name, value]) => ["--env", `${positional(name, "variable")}=${showSecrets || !isSensitiveVariable(name, value) ? value : REDACTED}`]),
    ...(spec.volumes ?? []).flatMap((volume) => ["--volume", positional(volume, "volume")]),
    ...(spec.network ? ["--network", positional(spec.network, "network")] : []),
    ...limitArgs(spec.memoryBytes, undefined, spec.restart),
    positional(spec.image, "image"),
    ...(spec.command ?? []).map((argument) => (showSecrets ? argument : redactText(argument)))
  ];
}

function buildArgs(operation: DockerOperation, showSecrets: boolean): string[] {
  switch (operation.kind) {
    case "container": return [operation.action, operation.container.id];
    case "remove-container": return ["rm", ...(operation.force ? ["--force"] : []), ...(operation.anonymousVolumes ? ["--volumes"] : []), operation.container.id];
    case "update-container": {
      const limits = limitArgs(operation.memoryBytes, operation.cpus, operation.restart);
      if (!limits.length) throw new Error("Nothing to update");
      return ["update", ...limits, operation.container.id];
    }
    case "exec": {
      if (!operation.script.trim()) throw new Error("Nothing to run");
      return ["exec", operation.container.id, "sh", "-c", showSecrets ? operation.script : redactText(operation.script)];
    }
    case "compose": {
      const services = operation.services.map((service) => composeName(service, "service", COMPOSE_SERVICE_NAME));
      const flags = operation.action === "up" ? ["--detach"] : operation.action === "down" && operation.removeVolumes ? ["--volumes"] : [];
      return [...composeArgs(operation.project), operation.action, ...flags, ...services];
    }
    case "pull-image": return ["pull", positional(operation.reference, "image")];
    case "remove-image": return ["image", "rm", ...(operation.force ? ["--force"] : []), positional(operation.reference || operation.id, "image")];
    case "remove-volume": return ["volume", "rm", positional(operation.name, "volume")];
    case "remove-network": return ["network", "rm", positional(operation.name, "network")];
    case "prune": return PRUNE_ARGS[operation.target];
    case "run": return runArgs(operation.spec, showSecrets);
  }
}

/** Arguments for `docker`. Throws when the operation carries a value that could be read as an option. */
export function operationArgs(operation: DockerOperation): string[] {
  return buildArgs(operation, true);
}

const quote = (value: string): string => (/^[\w@%+=:,./-]+$/u.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);

/** The same command for people to read: context, container names and secrets as requested. */
export function operationCommand(operation: DockerOperation, options: { revealSecrets?: boolean; contextName?: string | null } = {}): string {
  const named = "container" in operation ? { ...operation, container: { ...operation.container, id: operation.container.name } } : operation;
  return ["docker", ...(options.contextName ? ["--context", options.contextName] : []), ...buildArgs(named, options.revealSecrets ?? false)].map(quote).join(" ");
}

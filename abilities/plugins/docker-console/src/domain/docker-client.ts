import type { PluginCommandApi, PluginCommandRunOptions } from "@vetta-org/plugin-sdk";
import { failureFromError, failureFromOutput, DockerFailure } from "./docker-failure";
import { type DockerOperation, isLongRunning, operationArgs } from "./docker-operations";
import {
  CONTAINER_TEMPLATE, parseContainer, parseContext, parseDiskUsage, parseEngine, parseEvent, parseJsonLines, parseLogs, parseNetworks, parseStats
} from "./docker-parsers";
import type {
  ContainerSummary, DiskUsage, DockerContext, DockerEvent, EngineInfo, EnvironmentVariable, FilesystemChange, LogLine, NetworkSummary, ProcessRow, StatsSample
} from "./docker-types";
import { isSensitiveVariable } from "./redaction";

/** Health checks raise several exec events a second per container, so the feed names what it wants. */
const EVENT_ACTIONS = [
  "create", "start", "restart", "stop", "kill", "die", "oom", "pause", "unpause", "destroy", "rename", "update", "health_status",
  "pull", "delete", "remove", "connect", "disconnect", "prune"
];
const LONG_OPERATION_LIMIT_MS = 30 * 60_000;
const PROGRESS_INTERVAL_MS = 1_000;

export interface OperationOutput {
  output: string;
}

/** The only place that runs `docker`. Reads are methods here; changes go through `execute`, called by `OperationGate`. */
export class DockerClient {
  constructor(private readonly command: Pick<PluginCommandApi, "run" | "spawn">, private readonly contextName: () => string | null) {}

  private args(args: string[], contextName: string | null = this.contextName()): string[] {
    return contextName ? ["--context", contextName, ...args] : args;
  }

  private async run(args: string[], options: PluginCommandRunOptions & { tolerateFailure?: boolean } = {}, contextName?: string | null): Promise<{ stdout: string; stderr: string }> {
    const { tolerateFailure = false, ...runOptions } = options;
    let result: Awaited<ReturnType<PluginCommandApi["run"]>>;
    try {
      result = await this.command.run("docker", this.args(args, contextName), { timeoutMs: 30_000, ...runOptions });
    } catch (error) {
      throw failureFromError(error);
    }
    if (result.exitCode !== 0 && !(tolerateFailure && result.stdout.trim())) throw failureFromOutput(result.stderr, result.exitCode);
    return result;
  }

  /** Any other read-only query. Never pass a command that changes something: changes need the gate. */
  async query(args: string[], timeoutMs?: number): Promise<string> {
    return (await this.run(args, timeoutMs === undefined ? {} : { timeoutMs })).stdout;
  }

  async engine(contextName?: string | null): Promise<EngineInfo> {
    const { stdout } = await this.run(["info", "--format", "json"], { timeoutMs: 15_000 }, contextName);
    const value = JSON.parse(stdout) as { ServerErrors?: string[]; ServerVersion?: string };
    if (value.ServerErrors?.length || !value.ServerVersion) throw failureFromOutput(value.ServerErrors?.join("\n") || "Cannot connect to the Docker daemon", 1);
    return parseEngine(value);
  }

  async contexts(): Promise<DockerContext[]> {
    return parseJsonLines((await this.run(["context", "ls", "--format", "json"])).stdout).map(parseContext);
  }

  async containers(): Promise<ContainerSummary[]> {
    const ids = (await this.run(["ps", "--all", "--quiet", "--no-trunc"])).stdout.split("\n").filter(Boolean);
    if (!ids.length) return [];
    // A container removed between the two calls makes inspect fail for that id only.
    const { stdout } = await this.run(["container", "inspect", "--format", CONTAINER_TEMPLATE, ...ids], { tolerateFailure: true });
    return parseJsonLines(stdout).map(parseContainer);
  }

  async environment(containerId: string): Promise<EnvironmentVariable[]> {
    const { stdout } = await this.run(["container", "inspect", "--format", "{{json .Config.Env}}", containerId]);
    return ((JSON.parse(stdout) as string[] | null) ?? []).map((entry) => {
      const separator = entry.indexOf("=");
      const name = separator < 0 ? entry : entry.slice(0, separator);
      const value = separator < 0 ? "" : entry.slice(separator + 1);
      return { name, value, sensitive: isSensitiveVariable(name, value) };
    });
  }

  /** One sample per running container, keyed by the 12-character id. Takes about two seconds: Docker measures CPU over an interval. */
  async stats(): Promise<Map<string, StatsSample>> {
    const { stdout } = await this.run(["stats", "--no-stream", "--format", "json"]);
    const at = Date.now();
    return new Map(parseJsonLines(stdout).map((line) => parseStats(line, at)).map(({ id, sample }) => [id.slice(0, 12), sample]));
  }

  async events(sinceMs: number, untilMs: number): Promise<DockerEvent[]> {
    const { stdout } = await this.run([
      "events", "--since", (sinceMs / 1000).toFixed(3), "--until", (untilMs / 1000).toFixed(3),
      ...EVENT_ACTIONS.flatMap((action) => ["--filter", `event=${action}`]), "--format", "json"
    ], { timeoutMs: 15_000 });
    return parseJsonLines(stdout).map(parseEvent);
  }

  /** `since` accepts a line's own timestamp; that line comes back again and is for the caller to drop. */
  async logs(containerId: string, options: { tail?: number; since?: string; until?: string } = {}): Promise<LogLine[]> {
    const { stdout, stderr } = await this.run([
      "logs", "--timestamps", "--tail", String(options.tail ?? 500), ...(options.since ? ["--since", options.since] : []), ...(options.until ? ["--until", options.until] : []), containerId
    ]);
    return parseLogs(stdout, stderr);
  }

  async processes(containerId: string): Promise<ProcessRow[]> {
    const { stdout } = await this.run(["top", containerId, "-eo", "pid,user,time,args"]);
    return stdout.split("\n").slice(1).filter((line) => line.trim()).map((line) => {
      const [pid = "", user = "", time = "", ...command] = line.trim().split(/\s+/u);
      return { pid, user, time, command: command.join(" ") };
    });
  }

  async changes(containerId: string): Promise<FilesystemChange[]> {
    const kinds = { A: "added", C: "changed", D: "deleted" } as const;
    const { stdout } = await this.run(["container", "diff", containerId]);
    return stdout.split("\n").flatMap((line) => {
      const kind = kinds[line[0] as keyof typeof kinds];
      return kind ? [{ kind, path: line.slice(2) }] : [];
    });
  }

  async networks(): Promise<NetworkSummary[]> {
    const ids = (await this.run(["network", "ls", "--quiet", "--no-trunc"])).stdout.split("\n").filter(Boolean);
    if (!ids.length) return [];
    return parseNetworks(JSON.parse((await this.run(["network", "inspect", ...ids], { tolerateFailure: true })).stdout));
  }

  /** Docker walks every layer and volume, so this can take several seconds. */
  async diskUsage(): Promise<DiskUsage> {
    const [verbose, summary] = await Promise.all([
      this.run(["system", "df", "--verbose", "--format", "json"], { timeoutMs: 120_000 }),
      this.run(["system", "df", "--format", "json"], { timeoutMs: 120_000 })
    ]);
    return parseDiskUsage(JSON.parse(verbose.stdout), parseJsonLines(summary.stdout));
  }

  /** Make a change. Only `OperationGate` calls this. */
  async execute(operation: DockerOperation, onProgress?: (output: string) => void, contextName?: string | null): Promise<OperationOutput> {
    const args = operationArgs(operation);
    if (!isLongRunning(operation)) {
      const { stdout, stderr } = await this.run(args, { timeoutMs: 120_000 }, contextName);
      return { output: [stdout, stderr].map((text) => text.trim()).filter(Boolean).join("\n") };
    }
    return this.executeLong(args, onProgress, contextName);
  }

  private async executeLong(args: string[], onProgress?: (output: string) => void, contextName?: string | null): Promise<OperationOutput> {
    let handle: Awaited<ReturnType<PluginCommandApi["spawn"]>>;
    try {
      handle = await this.command.spawn("docker", this.args(args, contextName));
    } catch (error) {
      throw failureFromError(error);
    }
    const deadline = Date.now() + LONG_OPERATION_LIMIT_MS;
    const exited = new Promise<void>((resolve) => handle.onExit(() => resolve()));
    for (;;) {
      const status = await handle.status();
      onProgress?.(status.recentOutput);
      if (!status.running) {
        const exitCode = status.exit?.exitCode ?? null;
        const output = status.recentOutput.trim();
        if (exitCode === null) throw new DockerFailure("failed", output || "Interrupted");
        if (exitCode !== 0) throw failureFromOutput(output, exitCode);
        return { output };
      }
      if (Date.now() > deadline) {
        await handle.stop();
        throw new DockerFailure("timeout", status.recentOutput.trim());
      }
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, PROGRESS_INTERVAL_MS))]);
    }
  }
}

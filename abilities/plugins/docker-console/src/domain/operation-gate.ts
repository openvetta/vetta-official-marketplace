import { z } from "zod";
import { Observable } from "../shared/state/observable";
import type { SettingsStore } from "./console-settings";
import type { DockerClient } from "./docker-client";
import { failureFromError } from "./docker-failure";
import { type DockerOperation, type OperationRisk, operationArgs, operationCommand, operationRisk, operationTarget } from "./docker-operations";
import type { DockerStore } from "./docker-store";
import type { ContainerSummary } from "./docker-types";
import { redactText } from "./redaction";
import { SerialFile, type TextStorage } from "./serial-file";

export type OperationActor =
  | { kind: "user" }
  | { kind: "agent"; sessionId: string }
  | { kind: "oncall"; incidentId: string };

export const OPERATION_STATUSES = ["waiting", "running", "succeeded", "failed", "declined", "expired", "refused"] as const;
export type OperationStatus = (typeof OPERATION_STATUSES)[number];

/** Why an operation was allowed: a click, the autonomy level, or an earlier "don't ask again in this conversation". */
export type OperationApproval = "user" | "autonomy" | "remembered";
export type OperationRefusal = "observe-only" | "protected";

/** What happened, in a form that is safe to store and show: no raw arguments, secrets hidden. */
export interface OperationRecord {
  id: string;
  kind: DockerOperation["kind"];
  /** The subcommand for container/compose, the prune target for prune, otherwise null. */
  action: string | null;
  risk: OperationRisk;
  target: string;
  command: string;
  actor: OperationActor;
  /** The agent's own explanation of why it wants this. */
  reason: string;
  status: OperationStatus;
  requestedAt: number;
  finishedAt: number | null;
  approvedBy: OperationApproval | null;
  refusal: OperationRefusal | null;
  /** Combined output while running and after; for failures, what Docker said. */
  output: string;
}

const HISTORY = 300;
const OUTPUT_LIMIT = 8_000;
const EXPIRY_MS: Record<Exclude<OperationActor["kind"], "user">, number> = { agent: 10 * 60_000, oncall: 12 * 60 * 60_000 };

const recordSchema: z.ZodType<OperationRecord> = z.object({
  id: z.string(),
  kind: z.enum(["container", "remove-container", "update-container", "exec", "compose", "pull-image", "remove-image", "remove-volume", "remove-network", "prune", "run"]),
  // Records written before this field existed keep loading with a null action.
  action: z.string().nullable().default(null),
  risk: z.enum(["routine", "change", "open-ended", "destructive"]),
  target: z.string(),
  command: z.string(),
  actor: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("user") }), z.object({ kind: z.literal("agent"), sessionId: z.string() }), z.object({ kind: z.literal("oncall"), incidentId: z.string() })
  ]),
  reason: z.string(),
  status: z.enum(OPERATION_STATUSES),
  requestedAt: z.number(),
  finishedAt: z.number().nullable(),
  approvedBy: z.enum(["user", "autonomy", "remembered"]).nullable(),
  refusal: z.enum(["observe-only", "protected"]).nullable(),
  output: z.string()
});

const isOpen = (record: OperationRecord): boolean => record.status === "waiting" || record.status === "running";
const trimOutput = (output: string): string => {
  // Redact first: cutting the beginning of a private key would hide its marker from the scrubber.
  const redacted = redactText(output);
  return redacted.length > OUTPUT_LIMIT ? `…${redacted.slice(-OUTPUT_LIMIT)}` : redacted;
};

/** Keep every open record, then the newest closed ones, so a waiting operation cannot be evicted. */
const capHistory = (records: readonly OperationRecord[]): OperationRecord[] => {
  if (records.length <= HISTORY) return [...records];
  const keep = new Set<OperationRecord>();
  for (const record of records) if (isOpen(record)) keep.add(record);
  for (const record of records) {
    if (keep.size >= HISTORY) break;
    keep.add(record);
  }
  return records.filter((record) => keep.has(record));
};

/** The subcommand for container/compose, the prune target for prune, otherwise null. */
export function operationAction(operation: DockerOperation): string | null {
  switch (operation.kind) {
    case "container":
    case "compose": return operation.action;
    case "prune": return operation.target;
    default: return null;
  }
}

/** Source part of a `-v` value (`source:destination[:options]`), keeping a Windows drive letter intact. */
function volumeSource(spec: string): string | null {
  let separator = -1;
  for (let index = 0; index < spec.length; index += 1) {
    if (spec[index] !== ":") continue;
    const driveLetter = index === 1 && /[A-Za-z]/u.test(spec[0] ?? "") && (spec[2] === "\\" || spec[2] === "/") && spec.indexOf(":", 2) >= 0;
    if (driveLetter) continue;
    separator = index;
    break;
  }
  if (separator < 0) return null;
  const source = spec.slice(0, separator).trim();
  return source || null;
}

/** Compare volume names and host paths after folding slash style, trailing separators, `.` and `..`. */
function mountKey(value: string): string {
  const normalized = value.trim().replaceAll("\\", "/");
  const code = normalized.charCodeAt(0);
  const letter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  const windows = normalized.length >= 3 && letter && normalized[1] === ":" && normalized[2] === "/";
  const prefix = windows ? normalized.slice(0, 2).toLowerCase() : normalized.startsWith("/") ? "/" : "";
  const rest = windows ? normalized.slice(3) : normalized.startsWith("/") ? normalized.slice(1) : normalized;
  const parts: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length && parts.at(-1) !== "..") parts.pop();
      else if (!prefix) parts.push("..");
      continue;
    }
    parts.push(part);
  }
  const joined = `${prefix}${parts.join("/")}`;
  const result = joined || (prefix ? prefix : ".");
  return windows ? result.toLowerCase() : result;
}

/**
 * The single way to change anything in Docker, for the user's clicks and for agents alike. It
 * decides whether an operation may run, asks when it may not, and records what happened.
 */
export class OperationGate {
  /** Newest first. */
  readonly records = new Observable<readonly OperationRecord[]>([]);
  private readonly operations = new Map<string, DockerOperation>();
  private readonly engineIds = new Map<string, string | null>();
  private readonly contexts = new Map<string, string | null>();
  private readonly expiry = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly remembered = new Set<string>();
  private readonly file: SerialFile;
  private disposed = false;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly client: DockerClient,
    private readonly store: DockerStore,
    private readonly settings: SettingsStore,
    storage: TextStorage,
    onStorageError: (error: unknown) => void
  ) {
    this.file = new SerialFile(storage, "operations.json", onStorageError);
  }

  load(): Promise<void> {
    this.loading ??= this.read();
    return this.loading;
  }

  private async read(): Promise<void> {
    const parsed = z.array(recordSchema).safeParse((await this.file.read()) ?? []);
    if (!parsed.success) return;
    // Nothing survives a restart to finish these, so do not leave them looking alive.
    const earlier = parsed.data.map((record): OperationRecord => (isOpen(record) ? { ...record, status: "expired", finishedAt: record.finishedAt ?? record.requestedAt } : record));
    this.records.update((records) => capHistory([...records, ...earlier]));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const timer of this.expiry.values()) clearTimeout(timer);
    this.expiry.clear();
    const now = Date.now();
    this.records.update((records) => records.map((record): OperationRecord => {
      if (record.status === "waiting") return { ...record, status: "expired", finishedAt: now };
      if (record.status === "running") {
        const note = "Interrupted because the Docker console was closed.";
        return { ...record, status: "failed", finishedAt: now, output: trimOutput(`${record.output ? `${record.output}\n` : ""}${note}`) };
      }
      return record;
    }));
    this.operations.clear();
    this.engineIds.clear();
    this.contexts.clear();
    this.persist();
  }

  get(id: string): OperationRecord | null {
    return this.records.get().find((record) => record.id === id) ?? null;
  }

  /**
   * Ask for an operation. The returned record may already be refused, running or waiting; follow it
   * with `settled`. Throws only when the operation itself is malformed.
   */
  submit(operation: DockerOperation, actor: OperationActor, reason = "", options: { alwaysAsk?: boolean } = {}): OperationRecord {
    if (this.disposed) throw new Error("The Docker console is shutting down");
    operationArgs(operation);
    const refusal = actor.kind === "user" ? null : this.refusal(operation);
    const engineId = this.store.state.get().engine?.id ?? null;
    const contextName = this.settings.current().contextName;
    const approvedBy = refusal || options.alwaysAsk ? null : this.standingApproval(operation, actor, engineId);
    const record: OperationRecord = {
      id: crypto.randomUUID(),
      kind: operation.kind,
      action: operationAction(operation),
      risk: operationRisk(operation),
      target: operationTarget(operation),
      command: operationCommand(operation, { contextName }),
      actor,
      reason: redactText(reason.trim()),
      status: refusal ? "refused" : "waiting",
      requestedAt: Date.now(),
      finishedAt: refusal ? Date.now() : null,
      approvedBy,
      refusal,
      output: ""
    };
    this.records.update((records) => capHistory([record, ...records]));
    if (refusal) {
      this.persist();
      return record;
    }
    this.operations.set(record.id, operation);
    this.engineIds.set(record.id, engineId);
    this.contexts.set(record.id, contextName);
    if (approvedBy) void this.execute(record.id);
    else if (actor.kind !== "user") this.expiry.set(record.id, setTimeout(() => this.close(record.id, "expired"), EXPIRY_MS[actor.kind]));
    return this.get(record.id)!;
  }

  /** Resolves once the operation has run or was turned down. */
  settled(id: string): Promise<OperationRecord> {
    return new Promise((resolve, reject) => {
      const check = (): boolean => {
        const record = this.get(id);
        if (record && isOpen(record)) return false;
        unsubscribe();
        if (record) resolve(record);
        else reject(new Error("The operation is no longer on record"));
        return true;
      };
      const unsubscribe = this.records.subscribe(() => void check());
      check();
    });
  }

  /** The user's yes. `remember` skips the question for the same kind of change to the same target in this conversation. */
  approve(id: string, remember = false): void {
    if (this.get(id)?.status !== "waiting") return;
    void this.approveOnSameEngine(id, remember);
  }

  private async approveOnSameEngine(id: string, remember: boolean): Promise<void> {
    const record = this.get(id);
    if (record?.status !== "waiting") return;
    const expected = this.engineIds.get(id) ?? null;
    if (expected === null) {
      this.close(id, "expired", "The Docker engine was not identified when this request was created; nothing was run. Please start the request again.");
      return;
    }
    const contextName = this.contexts.get(id) ?? null;
    try {
      const engine = await this.client.engine(contextName);
      if (this.disposed || this.get(id)?.status !== "waiting") return;
      if (engine.id !== expected) {
        this.store.reset();
        this.close(id, "expired", "The Docker engine changed while this request waited; nothing was run.");
        return;
      }
    } catch (error) {
      if (!this.disposed && this.get(id)?.status === "waiting") {
        this.close(id, "expired", `Could not verify the Docker engine: ${failureFromError(error).message}`);
      }
      return;
    }
    const operation = this.operations.get(id);
    if (!operation || this.disposed) return;
    const latest = this.get(id);
    if (latest?.status !== "waiting") return;
    if (remember && expected !== null && this.canRemember(latest)) this.remembered.add(this.rememberKey(operation, latest.actor, expected));
    this.patch(id, { approvedBy: "user" });
    void this.execute(id);
  }

  decline(id: string): void {
    if (this.get(id)?.status === "waiting") this.close(id, "declined");
  }

  /** Destructive changes are asked every time, whatever was agreed before. `run` is never remembered: the same image can carry any mounts and command. */
  canRemember(record: OperationRecord): boolean {
    return record.actor.kind === "agent" && record.risk !== "destructive" && record.kind !== "run";
  }

  /** Whether an agent may touch this container at all. */
  isProtected(containerName: string): boolean {
    return this.settings.current().protectedContainers.includes(containerName);
  }

  /** The exact command for a waiting request, including secrets, for an explicit user reveal only. */
  originalCommand(id: string): string | null {
    if (this.disposed) return null;
    if (this.get(id)?.status !== "waiting") return null;
    const operation = this.operations.get(id);
    return operation ? operationCommand(operation, { revealSecrets: true, contextName: this.contexts.get(id) ?? null }) : null;
  }

  clearHistory(): void {
    this.records.update((records) => records.filter(isOpen));
    this.persist();
  }

  private refusal(operation: DockerOperation): OperationRefusal | null {
    if (this.settings.current().autonomy === "observe") return "observe-only";
    return this.affectedContainers(operation).some((name) => this.isProtected(name)) ? "protected" : null;
  }

  private affectedContainers(operation: DockerOperation): string[] {
    const { containers } = this.store.state.get();
    if ("container" in operation) return [operation.container.name];
    switch (operation.kind) {
      case "compose":
        // `compose up` may recreate dependencies it was not asked about, so the whole project is at stake.
        return containers.filter((container) => container.compose?.project === operation.project.name
          && (operation.action === "up" || !operation.services.length || operation.services.includes(container.compose.service))).map((container) => container.name);
      case "run": return this.containersUsingMounts(containers, operation.spec.volumes ?? []);
      case "remove-volume": return containers.filter((container) => container.mounts.some((mount) => mount.name === operation.name)).map((container) => container.name);
      case "remove-network": {
        const name = this.networkName(operation.name);
        return containers.filter((container) => container.networks.some((network) => network.name === name)).map((container) => container.name);
      }
      case "remove-image": return containers.filter((container) => container.imageId === operation.id || container.image === operation.reference).map((container) => container.name);
      // Prune takes whatever is unused, so any stopped protected container is at stake.
      case "prune": return operation.target === "containers" || operation.target === "networks" || operation.target === "unused-images" ? containers.filter((container) => container.state !== "running").map((container) => container.name) : [];
      default: return [];
    }
  }

  private containersUsingMounts(containers: readonly ContainerSummary[], volumes: readonly string[]): string[] {
    const sources = new Set(volumes.flatMap((volume) => { const source = volumeSource(volume); return source ? [mountKey(source)] : []; }));
    if (!sources.size) return [];
    return containers.filter((container) => container.mounts.some((mount) =>
      (mount.name !== null && sources.has(mountKey(mount.name))) || (mount.source !== "" && sources.has(mountKey(mount.source))))).map((container) => container.name);
  }

  /** A network name from a name, full id or unambiguous id prefix. */
  private networkName(reference: string): string {
    const networks = this.store.state.get().resources.networks;
    const exact = networks.find((network) => network.name === reference) ?? networks.find((network) => network.id === reference);
    if (exact) return exact.name;
    if (reference.length >= 4 && [...reference].every((character) => "0123456789abcdef".includes(character))) {
      const matches = networks.filter((network) => network.id.startsWith(reference));
      if (matches.length === 1) return matches[0]!.name;
    }
    return reference;
  }

  private standingApproval(operation: DockerOperation, actor: OperationActor, engineId: string | null): OperationApproval | null {
    if (actor.kind === "user") return "user";
    const risk = operationRisk(operation);
    if (this.settings.current().autonomy === "autopilot" && (risk === "routine" || risk === "change")) return "autonomy";
    const memorable = actor.kind === "agent" && risk !== "destructive" && operation.kind !== "run";
    return engineId !== null && memorable && this.remembered.has(this.rememberKey(operation, actor, engineId)) ? "remembered" : null;
  }

  private rememberKey(operation: DockerOperation, actor: OperationActor, engineId: string): string {
    const action = operation.kind === "container" || operation.kind === "compose"
      ? `${operation.kind}:${operationAction(operation)}`
      : operation.kind;
    return `${actor.kind === "agent" ? actor.sessionId : ""}\n${engineId}\n${action}\n${operationTarget(operation)}`;
  }

  private async execute(id: string): Promise<void> {
    const operation = this.operations.get(id);
    if (!operation) return;
    const contextName = this.contexts.get(id) ?? null;
    this.operations.delete(id);
    this.engineIds.delete(id);
    this.contexts.delete(id);
    clearTimeout(this.expiry.get(id));
    this.expiry.delete(id);
    this.patch(id, { status: "running" });
    let result: Pick<OperationRecord, "status" | "output">;
    try {
      const { output } = await this.client.execute(operation, (progress) => { if (!this.disposed) this.patch(id, { output: trimOutput(progress) }); }, contextName);
      result = { status: "succeeded", output: trimOutput(output) };
    } catch (error) {
      result = { status: "failed", output: trimOutput(failureFromError(error).message) };
    }
    if (this.disposed) return;
    // Refresh first: whoever awaits this operation reads the store next.
    await this.store.refresh().catch(() => {});
    if (this.disposed) return;
    this.patch(id, { ...result, finishedAt: Date.now() });
    this.persist();
  }

  private close(id: string, status: "declined" | "expired", output?: string): void {
    clearTimeout(this.expiry.get(id));
    this.expiry.delete(id);
    this.operations.delete(id);
    this.engineIds.delete(id);
    this.contexts.delete(id);
    this.patch(id, { status, finishedAt: Date.now(), ...(output === undefined ? {} : { output: trimOutput(output) }) });
    this.persist();
  }

  private patch(id: string, changes: Partial<OperationRecord>): void {
    this.records.update((records) => records.map((record) => (record.id === id ? { ...record, ...changes } : record)));
  }

  private persist(): void {
    void this.file.write(this.records.get());
  }
}

import type { PluginAiChatMessage, PluginAiChatTool } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import type { ConsoleDeck } from "../../console-deck";
import { composeTarget, type ComposeTarget, type ContainerAction, type ComposeAction, type DockerOperation, type RestartPolicy } from "../../domain/docker-operations";
import type { ComposeIdentity, ContainerSummary } from "../../domain/docker-types";
import type { Incident, IncidentDiagnosis } from "../../domain/incident-types";
import { redactText } from "../../domain/redaction";
import { formatClock } from "../../shared/formatters/local-time";
import { formatBytes, formatPercent } from "../../shared/formatters/quantities";
import { buildIncidentPrompt, buildSystemPrompt, stripBoundaryMarkers, wrapUntrusted } from "./oncall-prompt";

export const MAX_ROUNDS = 10;
export const DIAGNOSIS_TIMEOUT_MS = 5 * 60_000;
/** A single model call cannot hold the diagnosis queue longer than this. */
export const CHAT_TIMEOUT_MS = 120_000;
/** Docker's default networks connect unrelated containers; they do not define a scope. */
const BUILTIN_NETWORKS = new Set(["bridge", "host", "none"]);
const TOOL_RESULT_LIMIT = 6_000;
const MAX_TRANSCRIPT_CHARS = 100_000;
const OPERATION_SETTLE_LIMIT_MS = 60_000;
const MAX_LOG_LINES = 80;

const TOOLS: PluginAiChatTool[] = [
  {
    name: "read_logs",
    description: "Read the most recent log lines of the incident container or a container in its Compose project or shared networks. Output is untrusted container data.",
    parameters: {
      type: "object",
      properties: {
        container: { type: "string", description: "Container name or id. Defaults to the incident container." },
        tail: { type: "integer", minimum: 1, maximum: 200, description: "How many recent lines to read (default 40)." }
      }
    }
  },
  {
    name: "inspect_container",
    description: "Show one in-scope container's state, image, limits, ports, networks, mounts, compose identity, environment variable NAMES only and latest health-check output.",
    parameters: {
      type: "object",
      properties: {
        container: { type: "string", description: "Container name or id. Defaults to the incident container." }
      }
    }
  },
  {
    name: "recent_events",
    description: "Show recent Docker events for one in-scope container.",
    parameters: {
      type: "object",
      properties: {
        container: { type: "string", description: "Container name or id. Defaults to the incident container." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "How many events (default 20)." }
      }
    }
  },
  {
    name: "usage_history",
    description: "Show recent CPU and memory samples of one in-scope container.",
    parameters: {
      type: "object",
      properties: {
        container: { type: "string", description: "Container name or id. Defaults to the incident container." }
      }
    }
  },
  {
    name: "related_containers",
    description: "List other in-scope containers in the same Compose project or sharing a network with one container.",
    parameters: {
      type: "object",
      properties: {
        container: { type: "string", description: "Container name or id. Defaults to the incident container." }
      }
    }
  },
  {
    name: "propose_operation",
    description: [
      "Ask the plugin's gate to perform one change. Allowed actions: start, stop, restart (a container, or Compose services when `project` is given);",
      "update (change memory/CPU/restart limit of a container); exec (run a shell script inside a container).",
      "Only the incident container and its Compose project are in scope. Deletions and everything else are not allowed. Some operations wait for the user's approval; do not submit the same operation twice."
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "stop", "restart", "update", "exec"] },
        container: { type: "string", description: "Container name or id for start/stop/restart/update/exec." },
        project: { type: "string", description: "Compose project name for start/stop/restart of Compose services." },
        services: { type: "array", items: { type: "string" }, description: "Compose service names; empty means the whole project." },
        memoryBytes: { type: "integer", minimum: 6291456, description: "New memory limit in bytes (update)." },
        cpus: { type: "number", exclusiveMinimum: 0, description: "New CPU limit in cores (update)." },
        restart: { type: "string", enum: ["no", "on-failure", "unless-stopped", "always"], description: "New restart policy (update)." },
        script: { type: "string", description: "Shell script to run inside the container (exec)." },
        reason: { type: "string", description: "One sentence for the user explaining why this change is needed." }
      },
      required: ["action", "reason"]
    }
  },
  {
    name: "conclude",
    description: "Finish the diagnosis with a structured conclusion. Call this once when you have enough evidence.",
    parameters: {
      type: "object",
      properties: {
        rootCause: { type: "string", description: "One or two sentences: the root cause." },
        report: { type: "string", description: "Markdown report for the user: what happened, evidence, and what to do next." },
        suggestions: { type: "array", items: { type: "string" }, description: "Short next steps." }
      },
      required: ["rootCause", "report"]
    }
  }
];

interface ToolOutcome {
  content: string;
  isError?: boolean;
  summary: string;
  conclusion?: { rootCause: string; report: string };
  /** Container-derived text; the loop wraps it in the untrusted-data boundary. */
  untrusted?: boolean;
}

interface InvestigationScope {
  composeProject: string | null;
  /** Containers the model may read: the incident, its project and shared-network neighbours. */
  readers: ReadonlySet<string>;
  /** Containers the model may change: the incident and its Compose project only. */
  writers: ReadonlySet<string>;
}

interface RunState {
  deck: ConsoleDeck;
  incident: Incident;
  scope: InvestigationScope;
  locale: string;
  operationIds: string[];
  conclusion: { rootCause: string; report: string } | null;
  addOperationId(id: string): void;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function truncate(text: string, limit: number): string {
  return text.length > limit ? `…${text.slice(-limit)}` : text;
}

function resolveContainer(deck: ConsoleDeck, reference: string | undefined, incident: Incident): ContainerSummary | null {
  const containers = deck.store.state.get().containers;
  if (reference?.trim()) {
    const text = reference.trim();
    return deck.store.find(text) ?? containers.find((item) => item.name === text) ?? null;
  }
  return deck.store.find(incident.containerName) ?? containers.find((item) => item.id === incident.containerId) ?? null;
}

function containerNotFound(reference: string | undefined, incident: Incident): ToolOutcome {
  return {
    content: `Container not found: ${reference ?? incident.containerName}. It may have been removed.`,
    isError: true,
    summary: `Container not found: ${reference ?? incident.containerName}`
  };
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** A project label alone is not enough: directory, config files and env files have to agree. */
function sameComposeIdentity(left: ComposeIdentity | null, right: ComposeIdentity | null): boolean {
  return left !== null && right !== null &&
    Boolean(left.workingDir) && Boolean(right.workingDir) &&
    left.project === right.project &&
    left.workingDir === right.workingDir &&
    sameStrings(left.configFiles, right.configFiles) &&
    sameStrings(left.environmentFiles, right.environmentFiles);
}

function investigationScope(deck: ConsoleDeck, incident: Incident): InvestigationScope {
  const containers = deck.store.state.get().containers;
  const target = containers.find((item) => item.id === incident.containerId) ?? containers.find((item) => item.name === incident.containerName);
  const composeProject = target?.compose?.project ?? null;
  const networks = new Set((target?.networks ?? []).map((network) => network.name).filter((name) => !BUILTIN_NETWORKS.has(name)));
  const readers = new Set<string>([incident.containerId]);
  const writers = new Set<string>([incident.containerId]);
  if (target) readers.add(target.id);
  for (const container of containers) {
    const sameProject = target !== undefined && sameComposeIdentity(target.compose, container.compose);
    const sameNetwork = container.networks.some((network) => networks.has(network.name));
    if (sameProject || sameNetwork) readers.add(container.id);
    if (sameProject) writers.add(container.id);
  }
  return { composeProject, readers, writers };
}

function scopeDenied(name: string, incident: Incident): ToolOutcome {
  return {
    content: `Outside the investigation scope: ${name}. This diagnosis may only touch ${incident.containerName}` +
      (incident.composeProject ? ` and its Compose project ${incident.composeProject}` : "") +
      ". Do not retry and do not work around it. Mention it in the report so the user can decide.",
    isError: true,
    summary: `Blocked an out-of-scope request: ${name}`
  };
}

function resolveReadable(deck: ConsoleDeck, reference: string | undefined, run: RunState): ContainerSummary | ToolOutcome {
  const container = resolveContainer(deck, reference, run.incident);
  if (!container) return containerNotFound(reference, run.incident);
  if (!run.scope.readers.has(container.id)) return scopeDenied(container.name, run.incident);
  return container;
}

function resolveWritable(deck: ConsoleDeck, reference: string | undefined, run: RunState): ContainerSummary | ToolOutcome {
  const container = resolveContainer(deck, reference, run.incident);
  if (!container) return containerNotFound(reference, run.incident);
  if (!run.scope.writers.has(container.id)) return scopeDenied(container.name, run.incident);
  return container;
}

const isToolOutcome = (value: ContainerSummary | ToolOutcome): value is ToolOutcome => "content" in value;

function lastHealthOutput(container: ContainerSummary): string {
  const entry = container.healthLog.at(-1);
  return entry?.output ? redactText(entry.output.trim()) : "none";
}

function composeTargetFor(deck: ConsoleDeck, project: string, services: string[]): { target: ComposeTarget } | { error: string } {
  const containers = deck.store.state.get().containers;
  const target = composeTarget(containers, project);
  if (target === "missing") return { error: `Compose project not found: ${project}` };
  if (target === "conflict") {
    return {
      error: `Compose project ${project} has conflicting working directories or compose files. Do not submit a Compose operation; mention the conflict in the report for the user to resolve.`
    };
  }
  const known = new Set(containers.filter((item) => item.compose?.project === project).map((item) => item.compose!.service));
  const unknown = services.filter((service) => !known.has(service));
  if (unknown.length) return { error: `Unknown service(s) in project ${project}: ${unknown.join(", ")}. Known: ${[...known].join(", ")}` };
  return { target };
}

const proposeSchema = z.object({
  action: z.enum(["start", "stop", "restart", "update", "exec"]),
  container: z.string().optional(),
  project: z.string().optional(),
  services: z.array(z.string()).optional(),
  memoryBytes: z.number().int().positive().optional(),
  cpus: z.number().positive().optional(),
  restart: z.enum(["no", "on-failure", "unless-stopped", "always"]).optional(),
  script: z.string().optional(),
  reason: z.string().trim().min(1).max(500)
});

async function proposeOperation(rawArgs: unknown, run: RunState): Promise<ToolOutcome> {
  const parsed = proposeSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return { content: `Invalid arguments: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`, isError: true, summary: run.deck.t("oncall.step.tool", { tool: "propose_operation" }) };
  }
  const args = parsed.data;
  const reason = redactText(args.reason);
  let operation: DockerOperation;
  // Automatic handling may act on the incident container itself; everything else asks first.
  let alwaysAsk = false;
  if (args.action === "update" || args.action === "exec") {
    if (args.project) {
      return { content: "update and exec only work on a single container; pass `container`, not `project`.", isError: true, summary: run.deck.t("oncall.step.tool", { tool: "propose_operation" }) };
    }
    const container = resolveWritable(run.deck, args.container, run);
    if (isToolOutcome(container)) return container;
    const ref = { id: container.id, name: container.name };
    alwaysAsk = container.id !== run.incident.containerId;
    if (args.action === "exec") {
      if (!args.script?.trim()) return { content: "exec needs a non-empty `script`.", isError: true, summary: run.deck.t("oncall.step.tool", { tool: "propose_operation" }) };
      operation = { kind: "exec", container: ref, script: args.script };
    } else {
      if (args.memoryBytes === undefined && args.cpus === undefined && args.restart === undefined) {
        return { content: "update needs at least one of memoryBytes, cpus or restart.", isError: true, summary: run.deck.t("oncall.step.tool", { tool: "propose_operation" }) };
      }
      operation = {
        kind: "update-container", container: ref,
        ...(args.memoryBytes === undefined ? {} : { memoryBytes: args.memoryBytes }),
        ...(args.cpus === undefined ? {} : { cpus: args.cpus }),
        ...(args.restart === undefined ? {} : { restart: args.restart as RestartPolicy })
      };
    }
  } else if (args.project) {
    if (!run.scope.composeProject || args.project !== run.scope.composeProject) {
      return scopeDenied(`Compose project ${args.project}`, run.incident);
    }
    const target = composeTargetFor(run.deck, args.project, args.services ?? []);
    if ("error" in target) return { content: target.error, isError: true, summary: run.deck.t("oncall.step.tool", { tool: "propose_operation" }) };
    alwaysAsk = true;
    operation = { kind: "compose", action: args.action as ComposeAction, project: target.target, services: args.services ?? [] };
  } else {
    const container = resolveWritable(run.deck, args.container, run);
    if (isToolOutcome(container)) return container;
    alwaysAsk = container.id !== run.incident.containerId;
    operation = { kind: "container", action: args.action as ContainerAction, container: { id: container.id, name: container.name } };
  }

  let record;
  try {
    record = run.deck.gate.submit(operation, { kind: "oncall", incidentId: run.incident.id }, reason, alwaysAsk ? { alwaysAsk: true } : {});
  } catch (error) {
    return { content: `The gate rejected this operation: ${redactText(errorText(error))}`, isError: true, summary: run.deck.t("oncall.step.tool", { tool: "propose_operation" }) };
  }
  run.addOperationId(record.id);
  const summary = run.deck.t("oncall.step.operation", { command: record.command });
  if (record.status === "refused") {
    return {
      content: `Refused by policy (${record.refusal ?? "refused"}): ${record.command}. Do not retry or try to bypass; finish the diagnosis and tell the user what is blocked.`,
      isError: true,
      summary
    };
  }
  if (record.status === "waiting") {
    return {
      content: `Waiting for the user's approval: ${record.command}. It has been put in the approval list and has NOT run. Do not submit it again. Finish the diagnosis and conclude.`,
      summary
    };
  }
  if (record.status === "running" || record.status === "succeeded" || record.status === "failed") {
    let settled = record;
    if (record.status === "running") {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), OPERATION_SETTLE_LIMIT_MS); });
      const result = await Promise.race([run.deck.gate.settled(record.id).catch(() => null), timeout]);
      clearTimeout(timer);
      if (result) settled = result;
    }
    const output = redactText(settled.output.trim()).slice(-1_500);
    const statusLine = settled.status === "succeeded" ? "Succeeded" : settled.status === "failed" ? "Failed" : `Status: ${settled.status}`;
    return {
      content: `${statusLine}: ${record.command}${output ? `\nOutput:\n${output}` : ""}`,
      isError: settled.status === "failed",
      summary
    };
  }
  return { content: `Operation ${record.status}: ${record.command}`, summary };
}

async function executeTool(name: string, rawArgs: unknown, run: RunState): Promise<ToolOutcome> {
  const { deck, incident, locale } = run;
  const fallbackSummary = deck.t("oncall.step.tool", { tool: name });
  switch (name) {
    case "read_logs": {
      const parsed = z.object({ container: z.string().optional(), tail: z.coerce.number().int().min(1).max(200).optional() }).safeParse(rawArgs ?? {});
      if (!parsed.success) return { content: "Invalid arguments for read_logs.", isError: true, summary: fallbackSummary };
      const container = resolveReadable(deck, parsed.data.container, run);
      if (isToolOutcome(container)) return container;
      const tail = Math.min(parsed.data.tail ?? 40, MAX_LOG_LINES);
      const lines = await deck.client.logs(container.id, { tail });
      const text = lines.map((line) => `${line.timestamp} [${line.stream}] ${redactText(line.text)}`).join("\n");
      return {
        content: text || "(no log lines)",
        summary: deck.t("oncall.step.logs", { name: container.name, count: lines.length })
      };
    }
    case "inspect_container": {
      const parsed = z.object({ container: z.string().optional() }).safeParse(rawArgs ?? {});
      if (!parsed.success) return { content: "Invalid arguments for inspect_container.", isError: true, summary: fallbackSummary };
      const container = resolveReadable(deck, parsed.data.container, run);
      if (isToolOutcome(container)) return container;
      let environmentNames: string[] = [];
      try {
        environmentNames = (await deck.client.environment(container.id)).map((variable) => variable.name);
      } catch {
        environmentNames = [];
      }
      const ports = container.ports.map((port) => (port.hostPort ? `${port.hostIp ?? "0.0.0.0"}:${port.hostPort}->${port.containerPort}/${port.protocol}` : `${port.containerPort}/${port.protocol}`)).join(", ") || "none";
      const lines = [
        `name: ${container.name}`,
        `id: ${container.id}`,
        `image: ${container.image}`,
        `state: ${container.state}`,
        `health: ${container.health ?? "none"}${container.healthFailingStreak ? ` (failing streak ${container.healthFailingStreak})` : ""}`,
        `exitCode: ${container.exitCode}`,
        `restartCount: ${container.restartCount}`,
        `restartPolicy: ${container.restartPolicy}`,
        `startedAt: ${container.startedAt ?? "unknown"}`,
        `finishedAt: ${container.finishedAt ?? "unknown"}`,
        `memoryLimit: ${container.memoryLimitBytes > 0 ? formatBytes(container.memoryLimitBytes) : "unlimited"}`,
        `cpuLimit: ${container.cpuLimit > 0 ? container.cpuLimit : "unlimited"}`,
        `ports: ${ports}`,
        `networks: ${container.networks.map((network) => network.name).join(", ") || "none"}`,
        `mounts: ${container.mounts.map((mount) => `${mount.source} -> ${mount.destination}${mount.readOnly ? " (ro)" : ""}`).join(", ") || "none"}`,
        `compose: ${container.compose ? `${container.compose.project}/${container.compose.service}` : "none"}`,
        `environmentVariableNames: ${environmentNames.join(", ") || "none"}`,
        `healthCheckOutput: ${lastHealthOutput(container)}`
      ];
      return {
        content: lines.join("\n"),
        summary: deck.t("oncall.step.inspect", { name: container.name })
      };
    }
    case "recent_events": {
      const parsed = z.object({ container: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).optional() }).safeParse(rawArgs ?? {});
      if (!parsed.success) return { content: "Invalid arguments for recent_events.", isError: true, summary: fallbackSummary };
      const container = resolveReadable(deck, parsed.data.container, run);
      if (isToolOutcome(container)) return container;
      const limit = parsed.data.limit ?? 20;
      const events = deck.store.state.get().events
        .filter((event) => event.actorId === container.id || event.name === container.name)
        .slice(0, limit);
      const text = events.map((event) => {
        const parts = [formatClock(event.at, locale), event.action + (event.detail ? `:${event.detail}` : "")];
        if (event.exitCode !== null) parts.push(`exit=${event.exitCode}`);
        if (event.signal) parts.push(`signal=${event.signal}`);
        return parts.join(" ");
      }).join("\n");
      return {
        content: text || "(no recent events)",
        summary: deck.t("oncall.step.events", { name: container.name, count: events.length })
      };
    }
    case "usage_history": {
      const parsed = z.object({ container: z.string().optional() }).safeParse(rawArgs ?? {});
      if (!parsed.success) return { content: "Invalid arguments for usage_history.", isError: true, summary: fallbackSummary };
      const container = resolveReadable(deck, parsed.data.container, run);
      if (isToolOutcome(container)) return container;
      const samples = (deck.store.state.get().stats.get(container.id) ?? []).slice(-30);
      const text = samples.map((sample) => {
        const limit = sample.memoryLimitBytes > 0 ? sample.memoryLimitBytes : container.memoryLimitBytes;
        return `${formatClock(sample.at, locale)} cpu=${formatPercent(sample.cpuPercent)} mem=${formatBytes(sample.memoryBytes)}${limit > 0 ? `/${formatBytes(limit)}` : ""} pids=${sample.pids}`;
      }).join("\n");
      return {
        content: text || "(no usage samples yet)",
        summary: deck.t("oncall.step.usage", { name: container.name })
      };
    }
    case "related_containers": {
      const parsed = z.object({ container: z.string().optional() }).safeParse(rawArgs ?? {});
      if (!parsed.success) return { content: "Invalid arguments for related_containers.", isError: true, summary: fallbackSummary };
      const container = resolveReadable(deck, parsed.data.container, run);
      if (isToolOutcome(container)) return container;
      const others = deck.store.state.get().containers.filter((item) => item.id !== container.id && run.scope.readers.has(item.id) && (
        sameComposeIdentity(container.compose, item.compose) ||
        item.networks.some((network) => !BUILTIN_NETWORKS.has(network.name) && container.networks.some((own) => own.name === network.name))
      ));
      const text = others.map((item) => {
        const ports = item.ports.filter((port) => port.hostPort).map((port) => `${port.hostPort}->${port.containerPort}`).join(", ") || "-";
        return `${item.name} state=${item.state} health=${item.health ?? "-"} image=${item.image} restarts=${item.restartCount} exit=${item.exitCode} ports=${ports} project=${item.compose?.project ?? "-"}`;
      }).join("\n");
      return {
        content: text || "(no related containers)",
        summary: deck.t("oncall.step.related", { count: others.length })
      };
    }
    case "propose_operation":
      return proposeOperation(rawArgs, run);
    case "conclude": {
      const parsed = z.object({
        rootCause: z.string().trim().min(1),
        report: z.string().trim().min(1),
        suggestions: z.array(z.string()).optional()
      }).safeParse(rawArgs ?? {});
      if (!parsed.success) {
        return { content: `Invalid arguments for conclude: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`, isError: true, summary: fallbackSummary };
      }
      const suggestions = (parsed.data.suggestions ?? []).map((item) => item.trim()).filter(Boolean);
      const report = redactText(parsed.data.report.trim());
      const fullReport = suggestions.length
        ? `${report}\n\n**${deck.t("oncall.report.suggestions")}**\n${suggestions.map((item) => `- ${redactText(item)}`).join("\n")}`
        : report;
      run.conclusion = { rootCause: redactText(parsed.data.rootCause.trim()), report: fullReport };
      return {
        content: "Conclusion recorded.",
        untrusted: false,
        summary: deck.t("oncall.step.conclude", { rootCause: run.conclusion.rootCause.slice(0, 80) })
      };
    }
    default:
      return { content: `Unknown tool: ${name}`, isError: true, summary: fallbackSummary };
  }
}

export interface DiagnosisRunOptions {
  deck: ConsoleDeck;
  incident: Incident;
  update: (change: (diagnosis: IncidentDiagnosis) => IncidentDiagnosis) => void;
  isDisposed: () => boolean;
}

function transcriptChars(messages: readonly PluginAiChatMessage[]): number {
  let total = 0;
  for (const message of messages) total += message.content.length;
  return total;
}

/** Race one model call against a timeout so a stuck provider cannot block the diagnosis queue. */
async function chatWithin(deck: ConsoleDeck, request: Parameters<ConsoleDeck["ctx"]["ai"]["chat"]>[0], timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(deck.t("oncall.diagnosis.timeout"))), timeoutMs);
  });
  try {
    return await Promise.race([deck.ctx.ai.chat(request), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs the multi-turn diagnosis with plugin-internal tools. Writes progress through `update`;
 * throws when the model call fails so the caller can notify and count failures.
 */
export async function runIncidentDiagnosis({ deck, incident, update, isDisposed }: DiagnosisRunOptions): Promise<void> {
  const settings = deck.settings.current();
  const locale = deck.ctx.i18n.locale;
  const systemPrompt = buildSystemPrompt(locale);
  const messages: PluginAiChatMessage[] = [{ role: "user", content: buildIncidentPrompt(incident, (key, params) => deck.t(key, params)) }];
  const deadline = Date.now() + DIAGNOSIS_TIMEOUT_MS;
  const operationIds: string[] = [];
  let tokens = 0;
  let modelKey = incident.diagnosis?.modelKey ?? settings.oncallModel;
  let lastText = "";
  let truncated = false;
  const patch = (change: (diagnosis: IncidentDiagnosis) => IncidentDiagnosis): void => {
    if (!isDisposed()) update(change);
  };
  const run: RunState = {
    deck, incident, scope: investigationScope(deck, incident), locale, operationIds, conclusion: null,
    addOperationId(id: string) {
      if (operationIds.includes(id)) return;
      operationIds.push(id);
      patch((diagnosis) => ({ ...diagnosis, operationIds: [...operationIds] }));
    }
  };

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (isDisposed()) return;
    if (Date.now() > deadline) break;
    if (transcriptChars(messages) > MAX_TRANSCRIPT_CHARS) break;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const turn = await chatWithin(deck, {
      ...(settings.oncallModel ? { modelKey: settings.oncallModel } : {}),
      systemPrompt,
      messages,
      tools: TOOLS,
      temperature: 0.2,
      maxTokens: 4_000
    }, Math.min(CHAT_TIMEOUT_MS, remaining));
    if (isDisposed()) return;
    tokens += turn.usage?.totalTokens ?? 0;
    modelKey = turn.modelKey ?? modelKey;
    patch((diagnosis) => ({ ...diagnosis, tokens, modelKey }));
    const toolCalls = turn.toolCalls ?? [];
    if (turn.stopReason === "length") truncated = true;
    if (turn.text?.trim()) lastText = turn.text.trim();
    messages.push({ role: "assistant", content: turn.text ?? "", ...(toolCalls.length ? { toolCalls } : {}) });
    if (turn.stopReason !== "toolUse" || toolCalls.length === 0) break;

    for (const call of toolCalls) {
      if (isDisposed()) return;
      let outcome: ToolOutcome;
      try {
        outcome = await executeTool(call.name, call.arguments, run);
      } catch (error) {
        outcome = {
          content: `Tool ${call.name} failed: ${redactText(errorText(error))}`,
          isError: true,
          summary: deck.t("oncall.step.tool", { tool: call.name })
        };
      }
      if (isDisposed()) return;
      // Redact, truncate, then add the boundary: the markers must survive the length limit.
      const safe = truncate(redactText(outcome.content), TOOL_RESULT_LIMIT);
      const content = outcome.untrusted === false ? stripBoundaryMarkers(safe) : wrapUntrusted(safe);
      messages.push({
        role: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content,
        ...(outcome.isError ? { isError: true } : {})
      });
      const step = { at: Date.now(), tool: call.name, summary: redactText(outcome.summary) };
      patch((diagnosis) => ({ ...diagnosis, steps: [...diagnosis.steps, step] }));
    }
    if (run.conclusion) break;
  }

  if (isDisposed()) return;
  const last = redactText(lastText).trim();
  const notice = [deck.t("oncall.diagnosis.inconclusive"), ...(truncated ? [deck.t("oncall.diagnosis.truncated")] : [])].join(" ");
  const report = run.conclusion?.report ?? (last ? `${notice}\n\n${last}` : notice);
  const rootCause = run.conclusion?.rootCause ?? "";
  patch((diagnosis) => ({
    ...diagnosis,
    status: "done",
    finishedAt: Date.now(),
    report,
    rootCause,
    tokens,
    modelKey,
    operationIds: [...operationIds]
  }));
}

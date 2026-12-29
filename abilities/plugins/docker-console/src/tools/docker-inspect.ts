import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import type { ConsoleDeck } from "../console-deck";
import type { DockerEvent } from "../domain/docker-types";
import { REDACTED, isSensitiveVariable, redactText } from "../domain/redaction";
import { resolveContainer, similarNames } from "./container-lookup";
import { DATA_NOTICE, notFound, readReadyStore } from "./store-access";

const inputSchema = z.object({ container: z.string().min(1) }).strict();

export type InspectInput = z.infer<typeof inputSchema>;

function eventLine(event: DockerEvent): Record<string, unknown> {
  return {
    at: new Date(event.at).toISOString(),
    action: event.detail ? `${event.action}: ${redactText(event.detail)}` : event.action,
    ...(event.exitCode !== null ? { exitCode: event.exitCode } : {}),
    ...(event.signal ? { signal: event.signal } : {})
  };
}

export function createDockerInspectTool(deck: ConsoleDeck): PluginAgentToolRegistration<InspectInput> {
  return {
    id: "docker-inspect",
    name: "docker_inspect",
    label: "%tool.inspect.label%",
    description:
      "Read one container in full: state, health checks, exit code, resource limits, ports, mounts, networks, Compose identity, environment variable names (never their values), running processes, recent usage and recent events. Use it after docker_overview points at a container, or when the user asks how a container is configured or why it is unhealthy. Read-only. Use docker_logs for its output and docker_operate to change it.",
    parameters: {
      type: "object",
      properties: {
        container: { type: "string", description: "Exact container name (or unambiguous id prefix)." }
      },
      required: ["container"],
      additionalProperties: false
    },
    scope_use: ["conversation", "project"],
    handler: async ({ trigger }) => {
      const parsed = inputSchema.safeParse(trigger.input ?? {});
      if (!parsed.success) return { ok: false, error: "Invalid input: container is required.", hint: "Pass the exact container name." };
      const ready = await readReadyStore(deck);
      if (!ready.ok) return ready.problem;
      const state = ready.state;
      const container = resolveContainer(state, parsed.data.container);
      if (!container) return notFound(parsed.data.container, similarNames(state.containers.map((item) => item.name), parsed.data.container));

      const environment = await deck.client.environment(container.id).catch(() => null);
      const processes = container.state === "running" ? await deck.client.processes(container.id).catch(() => null) : null;
      const samples = state.stats.get(container.id) ?? [];
      const latest = samples.at(-1);
      const events = state.events
        .filter((event) => event.actorId === container.id || event.name === container.name)
        .slice(0, 15)
        .map(eventLine);
      const healthLog = container.healthLog.slice(-3).map((entry) => ({
        finishedAt: entry.finishedAt,
        exitCode: entry.exitCode,
        output: redactText(entry.output)
      }));

      const detail = {
        id: container.id.slice(0, 12),
        name: redactText(container.name),
        image: redactText(container.image),
        state: container.state,
        health: container.health,
        healthFailingStreak: container.healthFailingStreak,
        healthLog,
        exitCode: container.exitCode,
        oomKilled: container.oomKilled,
        error: redactText(container.error),
        restartCount: container.restartCount,
        restartPolicy: container.restartPolicy,
        createdAt: container.createdAt,
        startedAt: container.startedAt,
        finishedAt: container.finishedAt,
        command: redactText(container.command),
        limits: { memoryBytes: container.memoryLimitBytes, cpu: container.cpuLimit },
        privileged: container.privileged,
        networkMode: container.networkMode,
        tty: container.tty,
        ports: container.ports.map((port) => ({ containerPort: port.containerPort, protocol: port.protocol, hostIp: port.hostIp ? redactText(port.hostIp) : null, hostPort: port.hostPort })),
        mounts: container.mounts.map((mount) => ({ type: mount.type, name: mount.name ? redactText(mount.name) : null, source: redactText(mount.source), destination: redactText(mount.destination), readOnly: mount.readOnly })),
        networks: container.networks.map((network) => ({ name: redactText(network.name), ipAddress: network.ipAddress ? redactText(network.ipAddress) : null, aliases: network.aliases.map(redactText) })),
        labels: Object.fromEntries(Object.entries(container.labels).map(([key, value]) => [
          key,
          isSensitiveVariable(key, value) ? REDACTED : redactText(value)
        ])),
        compose: container.compose
          ? {
              project: redactText(container.compose.project),
              service: redactText(container.compose.service),
              workingDir: container.compose.workingDir ? redactText(container.compose.workingDir) : null,
              configFiles: container.compose.configFiles.map(redactText),
              environmentFiles: container.compose.environmentFiles.map(redactText),
              dependsOn: container.compose.dependsOn.map(redactText)
            }
          : null,
        environmentNames: environment ? environment.map((variable) => ({ name: redactText(variable.name), sensitive: variable.sensitive })) : null,
        processes: processes ? processes.map((row) => ({ pid: row.pid, user: redactText(row.user), time: row.time, command: redactText(row.command) })) : null,
        stats: latest
          ? {
              cpuPercent: Number(latest.cpuPercent.toFixed(1)),
              memoryBytes: latest.memoryBytes,
              memoryLimitBytes: latest.memoryLimitBytes,
              peakMemoryBytes: Math.max(...samples.map((sample) => sample.memoryBytes)),
              pids: latest.pids,
              samples: samples.length
            }
          : null,
        recentEvents: events
      };

      let nextStep: string;
      if (container.health === "unhealthy") nextStep = "The health check is failing: read healthLog output and call docker_logs for errors, fix the service or its configuration, then confirm it becomes healthy.";
      else if (container.oomKilled) nextStep = "The container was killed for using too much memory. Read docker_logs, then if appropriate ask the user and raise its limit with docker_operate (kind update-container).";
      else if (container.state === "exited" && ![0, 130, 137, 143].includes(container.exitCode)) nextStep = `The container exited with code ${container.exitCode}. Call docker_logs to find out why before restarting it.`;
      else if (container.state !== "running") nextStep = "The container is not running. Call docker_logs to see its last output; use docker_operate with action start or restart if the user agrees.";
      else nextStep = "Call docker_logs for recent output, or docker_operate to make an approved change.";

      return { ok: true, container: detail, notice: DATA_NOTICE, nextStep };
    }
  };
}

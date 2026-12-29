import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import type { ConsoleDeck } from "../console-deck";
import { composeProjects } from "../domain/docker-store";
import type { ContainerSummary, StatsSample } from "../domain/docker-types";
import { redactText } from "../domain/redaction";
import { containerMatchesFolder } from "./container-lookup";
import { DATA_NOTICE, problemFromError, readReadyStore } from "./store-access";

const inputSchema = z.object({
  cwd: z.string().optional().describe("Only include containers whose Compose project is in or around this folder."),
  includeDisk: z.boolean().optional().describe("Also summarize Docker disk usage. Can take several seconds.")
}).strict();

export type OverviewInput = z.infer<typeof inputSchema>;

function containerAttention(container: ContainerSummary, latest: StatsSample | undefined): string[] {
  const issues: string[] = [];
  if (container.state === "restarting") issues.push("restarting");
  if (container.health === "unhealthy") issues.push("unhealthy");
  if (container.oomKilled) issues.push("killed for running out of memory");
  if (container.state === "dead") issues.push("dead");
  if (container.state === "exited" && ![0, 130, 137, 143].includes(container.exitCode)) issues.push(`exited with code ${container.exitCode}`);
  if (latest && latest.memoryLimitBytes > 0 && latest.memoryBytes / latest.memoryLimitBytes >= 0.9) issues.push("memory above 90% of its limit");
  return issues;
}

const round = (value: number, digits = 1): number => Number(value.toFixed(digits));

export function createDockerOverviewTool(deck: ConsoleDeck): PluginAgentToolRegistration<OverviewInput> {
  return {
    id: "docker-overview",
    name: "docker_overview",
    label: "%tool.overview.label%",
    description:
      "Look at this computer's Docker engine: engine info, container counts and states, Compose projects, which containers need attention, open incidents and pending approvals, and optionally a disk summary. Use this first when the user asks what is running, what is broken, or why a container keeps restarting. Pass cwd to narrow the list to the Compose project for the current folder. Read-only: it never changes anything. For one container's configuration use docker_inspect; for its output use docker_logs; for disk cleanup use docker_disk; for changes use docker_operate.",
    parameters: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Folder path. When given, only containers of Compose projects in or around this folder are listed." },
        includeDisk: { type: "boolean", description: "Include a brief disk usage summary (runs docker system df; can take a few seconds)." }
      },
      additionalProperties: false
    },
    scope_use: ["conversation", "project"],
    handler: async ({ trigger }) => {
      const parsed = inputSchema.safeParse(trigger.input ?? {});
      if (!parsed.success) return { ok: false, error: `Invalid input: ${parsed.error.issues[0]?.message ?? "bad arguments"}`, hint: "Pass only cwd and includeDisk." };
      const input = parsed.data;
      const ready = await readReadyStore(deck);
      if (!ready.ok) return ready.problem;
      const state = ready.state;
      const all = state.containers;
      const containers = input.cwd ? all.filter((container) => containerMatchesFolder(container, input.cwd!)) : all;

      const engine = state.engine ?? (await deck.client.engine().catch(() => null));
      const projects = composeProjects(containers).map((project) => ({
        name: project.name,
        workingDir: project.workingDir,
        containers: project.containers.length,
        running: project.containers.filter((container) => container.state === "running").length,
        services: project.containers.map((container) => container.compose?.service ?? container.name)
      }));

      const attention: Array<{ container: string; issues: string[] }> = [];
      const rows = containers.map((container) => {
        const latest = state.stats.get(container.id)?.at(-1);
        const issues = containerAttention(container, latest);
        if (issues.length) attention.push({ container: redactText(container.name), issues });
        return {
          name: container.name,
          id: container.id.slice(0, 12),
          image: redactText(container.image),
          state: container.state,
          ...(container.health ? { health: container.health } : {}),
          ...(container.compose ? { project: container.compose.project, service: container.compose.service } : {}),
          ...(latest ? { cpuPercent: round(latest.cpuPercent), memoryBytes: latest.memoryBytes, ...(latest.memoryLimitBytes > 0 ? { memoryLimitBytes: latest.memoryLimitBytes } : {}) } : {}),
          ...(container.restartCount > 0 ? { restartCount: container.restartCount } : {}),
          ...(container.state === "exited" || container.exitCode !== 0 ? { exitCode: container.exitCode } : {}),
          ...(container.oomKilled ? { oomKilled: true } : {})
        };
      });

      const incidents = deck.incidents.incidents.get()
        .filter((incident) => incident.status === "open")
        .map((incident) => ({ container: redactText(incident.containerName), kind: incident.kind, occurrences: incident.occurrences, lastSeenAt: new Date(incident.lastSeenAt).toISOString() }));
      const pending = deck.gate.records.get()
        .filter((record) => record.status === "waiting")
        .map((record) => ({ operationId: record.id, target: redactText(record.target), risk: record.risk, requestedAt: new Date(record.requestedAt).toISOString() }));

      let disk: Record<string, unknown> | undefined;
      if (input.includeDisk) {
        await deck.store.loadResources().catch(() => {});
        const resources = deck.store.state.get().resources;
        if (resources.disk) {
          const usage = resources.disk;
          disk = {
            totals: usage.totals,
            counts: { images: usage.images.length, volumes: usage.volumes.length, buildCache: usage.buildCache.length },
            reclaimableWithoutVolumesBytes: usage.totals.images.reclaimableBytes + usage.totals.containers.reclaimableBytes + usage.totals.buildCache.reclaimableBytes,
            note: "Totals come from docker system df. totals.volumes.reclaimableBytes includes named volumes and is excluded above."
          };
        } else {
          disk = { error: resources.failure ? problemFromError(resources.failure).error : "Disk usage has not loaded yet." };
        }
      }

      const summary = {
        total: containers.length,
        running: containers.filter((container) => container.state === "running").length,
        stopped: containers.filter((container) => container.state === "exited" || container.state === "created").length,
        paused: containers.filter((container) => container.state === "paused").length,
        restarting: containers.filter((container) => container.state === "restarting").length,
        unhealthy: containers.filter((container) => container.health === "unhealthy").length,
        needAttention: attention.length
      };

      let nextStep: string;
      if (!all.length) nextStep = "No containers exist on this engine. If the user expects some, ask them to start their project or check that the right Docker engine is selected.";
      else if (input.cwd && !containers.length) nextStep = "No Compose project matches this folder. Call docker_overview without cwd to see all containers and their project folders.";
      else if (attention.length) nextStep = `Call docker_inspect on ${attention[0]!.container} to see its configuration and health, then docker_logs to read its recent errors before deciding what to change.`;
      else if (pending.length) nextStep = "Some operations are waiting for the user to approve them; ask the user to approve or decline instead of retrying.";
      else nextStep = "All containers look healthy. Use docker_inspect or docker_logs for a specific container, or docker_disk if the user asks about space.";

      return {
        ok: true,
        engine: engine ? { name: engine.name, version: engine.serverVersion, os: engine.operatingSystem, architecture: engine.architecture, cpus: engine.cpus, memoryBytes: engine.memoryBytes, storageDriver: engine.storageDriver } : null,
        scope: input.cwd ? { cwd: redactText(input.cwd), projects: projects.map((project) => project.name) } : { all: true },
        summary,
        projects,
        containers: rows,
        attention,
        incidents,
        pendingApprovals: pending,
        ...(disk ? { disk } : {}),
        notice: DATA_NOTICE,
        nextStep
      };
    }
  };
}

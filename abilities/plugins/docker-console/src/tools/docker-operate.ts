import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import { APPROVAL_CARD_TYPE } from "../constants";
import type { ConsoleDeck } from "../console-deck";
import { type ComposeAction, type ComposeTarget, type ContainerAction, type ContainerRef, type DockerOperation, type PruneTarget, type RestartPolicy, type RunSpec, composeTarget } from "../domain/docker-operations";
import type { DockerSnapshot } from "../domain/docker-store";
import type { ContainerSummary, ImageSummary, NetworkSummary, VolumeSummary } from "../domain/docker-types";
import { redactText } from "../domain/redaction";
import { notifyPendingApproval } from "../features/approvals/services/pending-approval-notice";
import { imageLabel, imageReference, parseReclaimedSpace } from "../features/resources/services/cleanup-plan";
import { resolveContainer, similarNames } from "./container-lookup";
import { DATA_NOTICE, notFound, problemFromFailure, readReadyStore } from "./store-access";

const CONTAINER_ACTIONS = ["start", "stop", "restart", "pause", "unpause", "kill"] as const;
const COMPOSE_ACTIONS = ["start", "stop", "restart", "up", "pull", "build", "down"] as const;
const PRUNE_TARGETS = ["containers", "dangling-images", "unused-images", "anonymous-volumes", "networks", "build-cache"] as const;

const inputSchema = z.object({
  kind: z.enum(["container", "remove-container", "update-container", "exec", "compose", "pull-image", "remove-image", "remove-volume", "remove-network", "prune", "run"]),
  reason: z.string().trim().min(1).max(500),
  container: z.string().min(1).optional(),
  action: z.string().min(1).optional(),
  force: z.boolean().optional(),
  anonymousVolumes: z.boolean().optional(),
  memoryBytes: z.number().int().min(6 * 1024 * 1024).optional(),
  cpus: z.number().positive().optional(),
  restart: z.enum(["no", "on-failure", "unless-stopped", "always"]).optional(),
  script: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  services: z.array(z.string().min(1)).optional(),
  removeVolumes: z.boolean().optional(),
  image: z.string().min(1).optional(),
  imageId: z.string().min(1).optional(),
  volume: z.string().min(1).optional(),
  network: z.string().min(1).optional(),
  target: z.enum(PRUNE_TARGETS).optional(),
  name: z.string().min(1).optional(),
  ports: z.array(z.string().min(1)).optional(),
  environment: z.record(z.string(), z.string()).optional(),
  volumes: z.array(z.string().min(1)).optional(),
  command: z.array(z.string()).optional()
}).strict();

export type OperateInput = z.infer<typeof inputSchema>;

interface Invalid {
  ok: false;
  error: string;
  hint: string;
}

const invalid = (error: string, hint: string): Invalid => ({ ok: false, error, hint });

function shortContainer(container: ContainerSummary): Record<string, unknown> {
  return {
    name: redactText(container.name),
    state: container.state,
    ...(container.health ? { health: container.health } : {}),
    exitCode: container.exitCode,
    restartCount: container.restartCount,
    ...(container.oomKilled ? { oomKilled: true } : {})
  };
}

function folderName(path: string | null): string | null {
  if (!path) return null;
  const parts = path.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts.at(-1)?.toLowerCase() ?? null;
}

async function loadNetworkAndVolumes(deck: ConsoleDeck): Promise<{ ok: true; networks: NetworkSummary[]; volumes: VolumeSummary[] } | Invalid> {
  let resources = deck.store.state.get().resources;
  if (!resources.disk) {
    await deck.store.loadResources().catch(() => {});
    resources = deck.store.state.get().resources;
  }
  if (!resources.disk) {
    return resources.failure
      ? problemFromFailure(resources.failure)
      : invalid("Docker's network and volume lists have not loaded yet.", "Try again in a moment, or call docker_disk to load the resource lists.");
  }
  return { ok: true, networks: resources.networks, volumes: resources.disk.volumes };
}

function networkMatches(networks: readonly NetworkSummary[], query: string): NetworkSummary[] {
  const text = query.trim();
  if (!text) return [];
  const byName = networks.filter((network) => network.name === text);
  if (byName.length) return byName;
  const lower = text.toLowerCase();
  if (!/^[0-9a-f]{4,}$/u.test(lower)) return [];
  return networks.filter((network) => {
    const id = network.id.toLowerCase();
    return id === lower || id.startsWith(lower);
  });
}

function candidateLines(names: ReadonlyArray<{ label: string; id?: string }>): string {
  return names.slice(0, 8).map((item) => (item.id ? `${item.label} (${item.id})` : item.label)).join(", ");
}

async function buildOperation(
  input: OperateInput,
  deck: ConsoleDeck,
  state: DockerSnapshot,
  sessionCwd: string | null
): Promise<{ ok: true; operation: DockerOperation } | Invalid> {
  const containerRef = (): { ok: true; ref: ContainerRef } | Invalid => {
    if (!input.container) return invalid(`kind "${input.kind}" needs a container name.`, "Pass container: the exact container name.");
    const found = resolveContainer(state, input.container);
    if (!found) {
      const similar = similarNames(state.containers.map((item) => item.name), input.container);
      return notFound(input.container, similar);
    }
    return { ok: true, ref: { id: found.id, name: found.name } };
  };

  switch (input.kind) {
    case "container": {
      const ref = containerRef();
      if (!ref.ok) return ref;
      if (!input.action || !(CONTAINER_ACTIONS as readonly string[]).includes(input.action)) {
        return invalid(`action must be one of: ${CONTAINER_ACTIONS.join(", ")}.`, "For container operations use start, stop, restart, pause, unpause or kill.");
      }
      return { ok: true, operation: { kind: "container", action: input.action as ContainerAction, container: ref.ref } };
    }
    case "remove-container": {
      const ref = containerRef();
      if (!ref.ok) return ref;
      return { ok: true, operation: { kind: "remove-container", container: ref.ref, force: input.force ?? false, anonymousVolumes: input.anonymousVolumes ?? false } };
    }
    case "update-container": {
      const ref = containerRef();
      if (!ref.ok) return ref;
      if (input.memoryBytes === undefined && input.cpus === undefined && input.restart === undefined) {
        return invalid("update-container needs at least one of memoryBytes, cpus or restart.", "Pass the limit you want to change, for example memoryBytes: 268435456.");
      }
      return {
        ok: true,
        operation: {
          kind: "update-container",
          container: ref.ref,
          ...(input.memoryBytes !== undefined ? { memoryBytes: input.memoryBytes } : {}),
          ...(input.cpus !== undefined ? { cpus: input.cpus } : {}),
          ...(input.restart !== undefined ? { restart: input.restart as RestartPolicy } : {})
        }
      };
    }
    case "exec": {
      const ref = containerRef();
      if (!ref.ok) return ref;
      if (!input.script?.trim()) return invalid("exec needs a script to run.", "Pass script: the shell command to run inside the container.");
      return { ok: true, operation: { kind: "exec", container: ref.ref, script: input.script } };
    }
    case "compose": {
      if (!input.project) return invalid("compose needs a project name.", "Call docker_overview to see Compose project names.");
      if (!input.action || !(COMPOSE_ACTIONS as readonly string[]).includes(input.action)) {
        return invalid(`action must be one of: ${COMPOSE_ACTIONS.join(", ")}.`, "For Compose use start, stop, restart, up, pull, build or down.");
      }
      const services = input.services ?? [];
      const found = composeTarget(state.containers, input.project);
      let target: ComposeTarget;
      if (found === "conflict") {
        // Compose labels can come from the image itself, so disagreeing members are never resolved by picking one.
        return invalid(
          `Compose project "${input.project}" is claimed by containers that point at different directories or compose files.`,
          "Nothing was run. The same project name points at different directories, which can be a forged label or a mixed-up setup. Ask the user to confirm which project this is. Do not retry with other arguments."
        );
      }
      if (found === "missing") {
        const knownProjects = [...new Set(state.containers.map((item) => item.compose?.project).filter((name): name is string => Boolean(name)))];
        if (sessionCwd && folderName(sessionCwd) === input.project.toLowerCase()) {
          target = { name: input.project, workingDir: sessionCwd, configFiles: [], environmentFiles: [] };
        } else {
          return invalid(
            knownProjects.length ? `Compose project "${input.project}" was not found. Known projects: ${knownProjects.join(", ")}.` : `Compose project "${input.project}" was not found and no Compose projects exist.`,
            "Call docker_overview to see the Compose project names, and use an exact one."
          );
        }
      } else {
        target = found;
        if (services.length > 0) {
          const members = state.containers.filter((item) => item.compose?.project === input.project);
          const known = new Set(members.map((item) => item.compose!.service));
          const unknown = services.filter((service) => !known.has(service));
          if (unknown.length > 0) {
            return invalid(`Unknown service(s) for project "${input.project}": ${unknown.join(", ")}.`, `Available services: ${[...known].join(", ")}.`);
          }
        }
      }
      return {
        ok: true,
        operation: {
          kind: "compose",
          action: input.action as ComposeAction,
          project: target,
          services,
          ...(input.action === "down" ? { removeVolumes: input.removeVolumes ?? false } : {})
        }
      };
    }
    case "pull-image": {
      if (!input.image) return invalid("pull-image needs an image reference.", "Pass image: for example nginx:latest.");
      return { ok: true, operation: { kind: "pull-image", reference: input.image } };
    }
    case "remove-image": {
      if (!input.image && !input.imageId) return invalid("remove-image needs an image reference or id.", "Call docker_disk to see image names and ids.");
      let disk = deck.store.state.get().resources.disk;
      if (!disk) {
        await deck.store.loadResources().catch(() => {});
        disk = deck.store.state.get().resources.disk;
      }
      const images = disk?.images ?? [];
      if (!disk) {
        return invalid(
          "Cannot read the image list right now, so the target image cannot be verified.",
          "Call docker_disk once to load the image list, then try again with an exact image reference from it."
        );
      }
      const candidateText = (candidate: ImageSummary): string => `${imageLabel(candidate)} (${candidate.id})`;
      const resolveImage = (query: string): ImageSummary | null => {
        const text = query.trim();
        // Docker reads a reference without a tag as :latest; never match an untagged repository by its bare name.
        // A colon in the registry host (registry:5000/app) is not a tag; only a colon after the last slash is.
        const hasTag = text.includes("@") || text.lastIndexOf(":") > text.lastIndexOf("/");
        const wanted = hasTag ? text : `${text}:latest`;
        const labels = images.filter((candidate) => imageLabel(candidate) === wanted);
        if (labels.length === 1) return labels[0]!;
        if (labels.length > 1) return null;
        const lower = text.toLowerCase();
        const matches = images.filter((candidate) => {
          const id = candidate.id.toLowerCase();
          const short = id.replace(/^sha256:/u, "");
          return id === lower || short === lower || (lower.length >= 6 && /^[0-9a-f]+$/u.test(lower) && short.startsWith(lower));
        });
        return matches.length === 1 ? matches[0]! : null;
      };
      const candidateList = images.slice(0, 8).map(candidateText).join(", ");
      const byImage = input.image ? resolveImage(input.image) : null;
      if (input.image && !byImage) {
        return invalid(
          images.length ? `No image matches "${input.image}". Known images and ids: ${candidateList}.` : `No image matches "${input.image}".`,
          "Call docker_disk to see image names and ids, then use an exact reference from the list."
        );
      }
      const byId = input.imageId ? resolveImage(input.imageId) : null;
      if (input.imageId && !byId) {
        return invalid(`No image matches id "${input.imageId}". Known images and ids: ${candidateList}.`, "Call docker_disk to see image ids, then pass an id from the list.");
      }
      if (byImage && byId && byImage.id !== byId.id) {
        return invalid(
          `image "${input.image}" and imageId "${input.imageId}" refer to different images.`,
          "Pass either image or imageId, or pass two values that refer to the same image from docker_disk."
        );
      }
      const match = byId ?? byImage;
      if (!match) return invalid("remove-image needs a known image.", "Call docker_disk to see image names and ids.");
      return { ok: true, operation: { kind: "remove-image", id: match.id, reference: imageReference(match), force: input.force ?? false } };
    }
    case "remove-volume": {
      if (!input.volume) return invalid("remove-volume needs a volume name.", "Pass volume: the exact volume name.");
      const loaded = await loadNetworkAndVolumes(deck);
      if (!loaded.ok) return loaded;
      const matches = loaded.volumes.filter((volume) => volume.name === input.volume!.trim());
      if (matches.length === 0) {
        return invalid(
          `No volume matches "${input.volume}". Known volumes: ${candidateLines(loaded.volumes.map((volume) => ({ label: volume.name }))) || "none"}.`,
          "Call docker_disk to see volume names, then pass an exact name."
        );
      }
      const match = matches[0]!;
      return { ok: true, operation: { kind: "remove-volume", name: match.name } };
    }
    case "remove-network": {
      if (!input.network) return invalid("remove-network needs a network name.", "Pass network: the exact network name, full id, or a unique id prefix.");
      const loaded = await loadNetworkAndVolumes(deck);
      if (!loaded.ok) return loaded;
      const matches = networkMatches(loaded.networks, input.network);
      if (matches.length === 0) {
        return invalid(
          `No network matches "${input.network}". Known networks and ids: ${candidateLines(loaded.networks.map((network) => ({ label: network.name, id: network.id }))) || "none"}.`,
          "Call docker_disk to see network names and ids, then pass an exact name or unique id prefix."
        );
      }
      if (matches.length > 1) {
        return invalid(
          `Network "${input.network}" is ambiguous; it matches ${matches.map((network) => `${network.name} (${network.id})`).join(", ")}.`,
          "Pass the exact network name or the full id."
        );
      }
      const match = matches[0]!;
      return { ok: true, operation: { kind: "remove-network", name: match.name } };
    }
    case "prune": {
      if (!input.target) return invalid(`prune needs a target: ${PRUNE_TARGETS.join(", ")}.`, "Pass target: one of the prune targets.");
      return { ok: true, operation: { kind: "prune", target: input.target as PruneTarget } };
    }
    case "run": {
      if (!input.image) return invalid("run needs an image.", "Pass image: the image to create the container from.");
      const spec: RunSpec = {
        image: input.image,
        ...(input.name ? { name: input.name } : {}),
        ...(input.ports ? { ports: input.ports } : {}),
        ...(input.environment ? { environment: input.environment } : {}),
        ...(input.volumes ? { volumes: input.volumes } : {}),
        ...(input.network ? { network: input.network } : {}),
        ...(input.restart ? { restart: input.restart as RestartPolicy } : {}),
        ...(input.memoryBytes !== undefined ? { memoryBytes: input.memoryBytes } : {}),
        ...(input.command ? { command: input.command } : {})
      };
      return { ok: true, operation: { kind: "run", spec } };
    }
  }
}

export function createDockerOperateTool(deck: ConsoleDeck): PluginAgentToolRegistration<OperateInput> {
  return {
    id: "docker-operate",
    name: "docker_operate",
    label: "%tool.operate.label%",
    description:
      "Request one change to Docker through the approval gate: start/stop/restart/pause/resume/kill a container, remove a container, update its memory/CPU/restart limits, run a shell script inside it, act on a Compose project, pull or remove an image, remove a volume or network, prune unused resources, or create and run a new container. Always pass a short reason explaining why. The user may be asked to approve; the call waits for their decision and returns the outcome. Deletions always ask; so do running a new container, a shell script inside one, and Compose up or build, which run whatever the compose file contains. Protected containers or observe-only mode are refused. A Compose project whose containers point at different directories is refused too: that project name cannot be trusted, so ask the user instead of retrying. Read-only checks belong to docker_overview, docker_inspect, docker_logs and docker_disk. Never try to bypass a refusal with the shell; talk to the user instead.",
    parameters: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["container", "remove-container", "update-container", "exec", "compose", "pull-image", "remove-image", "remove-volume", "remove-network", "prune", "run"],
          description: "Which kind of change to request."
        },
        reason: { type: "string", description: "Why this change is needed, in one short sentence shown to the user." },
        container: { type: "string", description: "Container name for container, remove-container, update-container and exec." },
        action: {
          type: "string",
          enum: ["start", "stop", "restart", "pause", "unpause", "kill", "up", "pull", "build", "down"],
          description: "For kind container: start, stop, restart, pause, unpause or kill. For kind compose: start, stop, restart, up, pull, build or down. up and build run whatever the compose file contains, so they always ask."
        },
        force: { type: "boolean", description: "For remove-container or remove-image: force removal." },
        anonymousVolumes: { type: "boolean", description: "For remove-container: also remove anonymous volumes attached to it." },
        memoryBytes: { type: "integer", minimum: 6291456, description: "Memory limit in bytes (at least 6 MiB) for update-container or run." },
        cpus: { type: "number", exclusiveMinimum: 0, description: "CPU limit in cores for update-container." },
        restart: { type: "string", enum: ["no", "on-failure", "unless-stopped", "always"], description: "Restart policy for update-container or run." },
        script: { type: "string", description: "For exec: shell script to run inside the container." },
        project: { type: "string", description: "For compose: Compose project name." },
        services: { type: "array", items: { type: "string" }, description: "For compose: services to act on; omit for the whole project." },
        removeVolumes: { type: "boolean", description: "For compose down: also remove named volumes (destructive)." },
        image: { type: "string", description: "Image reference for pull-image, remove-image or run." },
        imageId: { type: "string", description: "Image id for remove-image when the reference is ambiguous." },
        volume: { type: "string", description: "Volume name for remove-volume." },
        network: { type: "string", description: "Network name for remove-network." },
        target: {
          type: "string",
          enum: ["containers", "dangling-images", "unused-images", "anonymous-volumes", "networks", "build-cache"],
          description: "For prune: what to clean up."
        },
        name: { type: "string", description: "For run: container name." },
        ports: { type: "array", items: { type: "string" }, description: "For run: port mappings like 8080:80." },
        environment: { type: "object", additionalProperties: { type: "string" }, description: "For run: environment variables." },
        volumes: { type: "array", items: { type: "string" }, description: "For run: volume mounts like data:/data or /host:/data:ro." },
        command: { type: "array", items: { type: "string" }, description: "For run: command and arguments overriding the image default." }
      },
      required: ["kind", "reason"],
      additionalProperties: false
    },
    scope_use: ["conversation", "project"],
    presentsUi: true,
    handler: async ({ trigger, session }) => {
      const rawInput = trigger.input;
      const parsed = inputSchema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        return invalid(`Invalid input: ${parsed.error.issues[0]?.message ?? "bad arguments"}.`, "Check the fields for this kind and pass a non-empty reason.");
      }
      const input = parsed.data;
      const ready = await readReadyStore(deck);
      if (!ready.ok) return ready.problem;
      const built = await buildOperation(input, deck, ready.state, session.cwd ?? null);
      if (!built.ok) return built;

      let record;
      try {
        record = deck.gate.submit(built.operation, { kind: "agent", sessionId: session.id }, input.reason);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return invalid(`Invalid operation: ${redactText(message)}`, "Adjust the values so they are plain names, images or ports, then try once.");
      }

      const closeNotice = notifyPendingApproval(deck, record, session.id);
      let noticeClosed = false;
      const closeNoticeOnce = (): void => {
        if (!closeNotice || noticeClosed) return;
        noticeClosed = true;
        closeNotice();
      };
      // Close the reminder as soon as the user decides or it expires, not when execution finishes.
      const stopWatching = closeNotice
        ? deck.gate.records.subscribe(() => {
            const current = deck.gate.get(record.id);
            if (!current || current.status !== "waiting") closeNoticeOnce();
          })
        : null;
      let settled;
      try {
        settled = await deck.gate.settled(record.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return invalid(redactText(message), "Call docker_overview to check the current state, then try again if it still applies.");
      } finally {
        stopWatching?.();
        closeNoticeOnce();
      }


      const cards = [{ type: APPROVAL_CARD_TYPE, key: settled.id, payload: { operationId: settled.id } }];
      const output = redactText(settled.output);

      if (settled.status === "succeeded") {
        const state = deck.store.state.get();
        let containerState: Record<string, unknown> | undefined;
        let projectState: Array<Record<string, unknown>> | undefined;
        if (built.operation.kind === "container" || built.operation.kind === "update-container" || built.operation.kind === "exec") {
          const fresh = resolveContainer(state, built.operation.container.id) ?? resolveContainer(state, built.operation.container.name);
          containerState = fresh ? shortContainer(fresh) : { name: redactText(built.operation.container.name), removed: true };
        } else if (built.operation.kind === "remove-container") {
          const fresh = resolveContainer(state, built.operation.container.id) ?? resolveContainer(state, built.operation.container.name);
          containerState = fresh ? shortContainer(fresh) : { name: redactText(built.operation.container.name), removed: true };
        } else if (built.operation.kind === "compose") {
          const projectName = built.operation.project.name;
          projectState = state.containers.filter((item) => item.compose?.project === projectName).map(shortContainer);
        } else if (built.operation.kind === "run") {
          const fresh = built.operation.spec.name ? resolveContainer(state, built.operation.spec.name) : null;
          containerState = fresh ? shortContainer(fresh) : undefined;
        }
        const reclaimedBytes = built.operation.kind === "prune" ? parseReclaimedSpace(settled.output) : null;
        let nextStep: string;
        if (containerState && typeof containerState.state === "string") {
          if (containerState.health === "unhealthy" || containerState.state === "restarting" || (containerState.state === "exited" && ![0, 130, 137, 143].includes(Number(containerState.exitCode)))) {
            nextStep = "The command succeeded but the container is still not healthy. Call docker_logs to find the underlying cause instead of repeating the same operation.";
          } else {
            nextStep = "The change succeeded and the container state is above. Call docker_logs or docker_inspect if you need to confirm it recovered.";
          }
        } else if (built.operation.kind === "remove-container") {
          nextStep = "The container is gone. Call docker_overview if you need the updated list.";
        } else if (built.operation.kind === "prune" || built.operation.kind === "remove-image" || built.operation.kind === "remove-volume" || built.operation.kind === "remove-network") {
          nextStep = "The removal succeeded. Call docker_disk to see the updated usage if the user asked about space.";
        } else {
          nextStep = "The change succeeded. Use docker_overview or docker_inspect to confirm the current state before reporting back.";
        }
        return {
          ok: true,
          status: settled.status,
          approvedBy: settled.approvedBy,
          command: redactText(settled.command),
          ...(output ? { output } : {}),
          ...(containerState ? { containerState } : {}),
          ...(projectState ? { projectState } : {}),
          ...(reclaimedBytes !== null ? { reclaimedBytes } : {}),
          cards,
          notice: DATA_NOTICE,
          nextStep
        };
      }

      if (settled.status === "failed") {
        return {
          ok: false,
          status: settled.status,
          error: "Docker could not complete the operation.",
          command: redactText(settled.command),
          ...(output ? { output } : {}),
          cards,
          notice: DATA_NOTICE,
          hint: "Read Docker's output above. Fix the cause before trying again; do not repeat the same request unchanged."
        };
      }

      if (settled.status === "declined") {
        return {
          ok: false,
          status: settled.status,
          error: "The user declined this operation, so it did not run.",
          command: redactText(settled.command),
          cards,
          hint: "Do not retry or work around this. Ask the user what they would like to do instead."
        };
      }

      if (settled.status === "expired") {
        const reason = redactText(settled.output.trim());
        if (reason) {
          // Not a timeout: the engine changed, could not be verified, or was unknown when the request was made.
          const unverifiable = /^Could not verify the Docker engine/u.test(reason);
          return {
            ok: false,
            status: settled.status,
            error: `The request expired without running: ${reason}`,
            command: redactText(settled.command),
            output: reason,
            cards,
            hint: unverifiable
              ? "Docker could not be checked while the approval was handled, so nothing ran. Call docker_overview to confirm Docker is reachable, then ask the user whether to request this again."
              : "Nothing was run. You may request it again: it will wait for the user's approval on whichever Docker engine is current then."
          };
        }
        return {
          ok: false,
          status: settled.status,
          error: "The user did not answer in time, so the request expired without running.",
          command: redactText(settled.command),
          cards,
          hint: "Ask the user whether they still want this before requesting it again."
        };
      }

      if (settled.status === "refused") {
        const observeOnly = settled.refusal === "observe-only";
        return {
          ok: false,
          status: settled.status,
          refusal: settled.refusal,
          error: observeOnly
            ? "Docker is in observe-only mode, so agents may not change anything."
            : `The target "${settled.target}" is protected from agent changes.`,
          command: redactText(settled.command),
          cards,
          hint: observeOnly
            ? "Do not retry or work around this. Tell the user that agents can only look right now, and that they can change the autonomy level in the Docker panel if they want changes."
            : "Do not retry or bypass this. Ask the user to make this change themselves or remove the protection in the Docker panel."
        };
      }

      return {
        ok: false,
        status: settled.status,
        error: "The operation ended in an unexpected state.",
        cards,
        hint: "Call docker_overview to check the current state and tell the user what happened."
      };
    }
  };
}

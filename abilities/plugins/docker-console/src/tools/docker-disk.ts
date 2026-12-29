import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import type { ConsoleDeck } from "../console-deck";
import { redactText } from "../domain/redaction";
import { cleanupPlan, imageLabel } from "../features/resources/services/cleanup-plan";
import { DATA_NOTICE, problemFromFailure, readReadyStore } from "./store-access";

const inputSchema = z.object({
  refresh: z.boolean().optional().describe("Read fresh disk usage instead of reusing the last result.")
}).strict();

export type DiskInput = z.infer<typeof inputSchema>;

export function createDockerDiskTool(deck: ConsoleDeck): PluginAgentToolRegistration<DiskInput> {
  return {
    id: "docker-disk",
    name: "docker_disk",
    label: "%tool.disk.label%",
    description:
      "Measure what Docker is using on disk (images, volumes, container writable layers, build cache) and list safe-to-risky cleanup suggestions with what each would delete and roughly how much it frees. Use it when the user asks what takes space, says disk is full, or wants a cleanup plan. Read-only. Named volumes are never included in bulk cleanup. To actually delete anything, call docker_operate (kind prune or remove-*) with a reason; deletions always wait for the user's approval. Do not run docker prune in the shell.",
    parameters: {
      type: "object",
      properties: {
        refresh: { type: "boolean", description: "Force a fresh measurement (docker system df -v can take several seconds)." }
      },
      additionalProperties: false
    },
    scope_use: ["conversation", "project"],
    handler: async ({ trigger }) => {
      const parsed = inputSchema.safeParse(trigger.input ?? {});
      if (!parsed.success) return { ok: false, error: `Invalid input: ${parsed.error.issues[0]?.message ?? "bad arguments"}`, hint: "Pass only an optional refresh boolean." };
      const ready = await readReadyStore(deck);
      if (!ready.ok) return ready.problem;
      const before = ready.state.resources;
      if (parsed.data.refresh || !before.disk) await deck.store.loadResources().catch(() => {});
      const state = deck.store.state.get();
      const resources = state.resources;
      if (!resources.disk) {
        return resources.failure
          ? problemFromFailure(resources.failure)
          : { ok: false, error: "Disk usage has not loaded yet.", hint: "Try again in a moment." };
      }
      const disk = resources.disk;
      const networks = resources.networks;
      const plan = cleanupPlan(disk, state.containers, networks);

      const namedVolumes = disk.volumes.filter((volume) => !volume.anonymous);
      const topImages = [...disk.images]
        .sort((left, right) => Math.max(right.uniqueBytes, right.sizeBytes - right.sharedBytes) - Math.max(left.uniqueBytes, left.sizeBytes - left.sharedBytes))
        .slice(0, 5)
        .map((image) => ({ image: redactText(imageLabel(image)), uniqueBytes: image.uniqueBytes, sizeBytes: image.sizeBytes, containers: image.containers }));
      const topVolumes = [...disk.volumes]
        .sort((left, right) => right.sizeBytes - left.sizeBytes)
        .slice(0, 5)
        .map((volume) => ({ name: redactText(volume.name), bytes: volume.sizeBytes, links: volume.links, anonymous: volume.anonymous, composeProject: volume.composeProject ? redactText(volume.composeProject) : null }));

      const suggestions = plan.map((suggestion) => ({
        target: suggestion.target,
        safety: suggestion.safety,
        bound: suggestion.bound,
        itemCount: suggestion.items.length,
        items: suggestion.items.slice(0, 10).map((item) => redactText(item)),
        reclaimableBytes: suggestion.reclaimableBytes,
        runWith: { kind: "prune", target: suggestion.target }
      }));

      const reclaimableWithoutVolumesBytes =
        disk.totals.images.reclaimableBytes + disk.totals.containers.reclaimableBytes + disk.totals.buildCache.reclaimableBytes;

      let nextStep: string;
      if (suggestions.length) nextStep = `Explain the suggestions to the user, start with the safest (${suggestions[0]!.target}), and call docker_operate with kind "prune" and that target plus a reason. Deletions always wait for the user's approval; do not run docker prune in the shell.`;
      else nextStep = "Nothing can be reclaimed by prune right now. Named volumes are never cleaned in bulk; only suggest deleting one if the user explicitly confirms it holds no needed data.";

      return {
        ok: true,
        usage: {
          totals: disk.totals,
          counts: { images: disk.images.length, volumes: disk.volumes.length, namedVolumes: namedVolumes.length, buildCache: disk.buildCache.length, networks: networks.length },
          reclaimableWithoutVolumesBytes,
          note: "Totals come from docker system df. totals.volumes.reclaimableBytes includes named volumes and is not counted in reclaimableWithoutVolumesBytes."
        },
        largest: { images: topImages, volumes: topVolumes },
        suggestions,
        note: "Named volumes may hold database data and are never part of bulk prune. bound says whether each suggestion's bytes are exact, at least, or at most what its prune command frees; items lists what it removes.",
        notice: DATA_NOTICE,
        nextStep
      };
    }
  };
}

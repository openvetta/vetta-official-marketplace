import type { PruneTarget } from "../../../domain/docker-operations";
import type { BuildCacheEntry, ContainerSummary, DiskUsage, ImageSummary, NetworkSummary } from "../../../domain/docker-types";
import { parseSize } from "../../../domain/size-text";

export type CleanupSafety = "safe" | "caution" | "risky";
/** Whether a reclaimed size is exact, a lower bound, or an upper bound. */
export type CleanupBound = "exact" | "at-least" | "at-most";

/** One prune the user can run as a whole, in the order the UI lists it. */
export interface CleanupSuggestion {
  target: PruneTarget;
  /** Objects the prune command removes, within what the usage report can tell. */
  items: string[];
  reclaimableBytes: number;
  safety: CleanupSafety;
  bound: CleanupBound;
}

const STOPPED_STATES = new Set(["created", "exited", "dead"]);

/**
 * `docker builder prune` without `--all` keeps shared records and internal/frontend records
 * (BuildKit cache/manager.go pruneOnce). Only unshared, unused regular-type records are removed.
 */
const PRUNE_KEPT_CACHE_TYPES = new Set(["internal", "frontend"]);

export function shortImageId(id: string): string {
  return id.replace(/^sha256:/u, "").slice(0, 12);
}

export function imageLabel(image: Pick<ImageSummary, "repository" | "tag" | "id">): string {
  if (image.repository && image.tag) return `${image.repository}:${image.tag}`;
  if (image.repository) return `${image.repository}:<none>`;
  return shortImageId(image.id);
}

/** A name is only safe for commands when both repository and tag are present; otherwise use the id. */
export function imageReference(image: Pick<ImageSummary, "repository" | "tag" | "id">): string {
  return image.repository && image.tag ? `${image.repository}:${image.tag}` : image.id;
}

/**
 * `docker image prune` (without `--all`) deletes images with no NamedTagged reference, including
 * repository digests shown as `repo:<none>`. See moby v28.2.2 daemon/images/image_prune.go.
 */
export function isDanglingImage(image: Pick<ImageSummary, "repository" | "tag">): boolean {
  return image.tag === null;
}

export function isStoppedContainer(container: Pick<ContainerSummary, "state">): boolean {
  return STOPPED_STATES.has(container.state);
}

export function stoppedContainers(containers: readonly ContainerSummary[]): ContainerSummary[] {
  return containers.filter(isStoppedContainer);
}

export function unusedImages(disk: DiskUsage): ImageSummary[] {
  return disk.images.filter((image) => image.containers === 0);
}

export function unusedAnonymousVolumes(disk: DiskUsage): DiskUsage["volumes"] {
  return disk.volumes.filter((volume) => volume.anonymous && volume.links === 0);
}

export function unusedNetworks(networks: readonly NetworkSummary[]): NetworkSummary[] {
  return networks.filter((network) => !network.builtin && network.containerIds.length === 0);
}

/** Cache records `docker builder prune --force` (without `--all`) removes. */
export function prunableBuildCache(entries: readonly BuildCacheEntry[]): BuildCacheEntry[] {
  return entries.filter((entry) => !entry.inUse && !entry.shared && !PRUNE_KEPT_CACHE_TYPES.has(entry.type));
}

/**
 * Suggestions ordered from safest to riskiest. Image and container totals come straight from
 * `docker system df`; sizes for prunes that Docker does not report directly are derived from the
 * matching objects with an explicit bound. Named volumes are never part of one-click cleanup.
 */
export function cleanupPlan(
  disk: DiskUsage,
  containers: readonly ContainerSummary[],
  networks: readonly NetworkSummary[]
): CleanupSuggestion[] {
  const suggestions: CleanupSuggestion[] = [];

  const cacheEntries = prunableBuildCache(disk.buildCache);
  if (cacheEntries.length) {
    suggestions.push({
      target: "build-cache",
      items: cacheEntries.map((entry) => entry.description || entry.id),
      reclaimableBytes: cacheEntries.reduce((sum, entry) => sum + Math.max(entry.sizeBytes, 0), 0),
      safety: "safe",
      bound: "exact"
    });
  }

  const dangling = unusedImages(disk).filter(isDanglingImage);
  if (dangling.length) {
    suggestions.push({
      target: "dangling-images",
      items: dangling.map(imageLabel),
      // Docker does not report a dangling-only total; exclusive sizes are a lower bound.
      reclaimableBytes: dangling.reduce((sum, image) => sum + Math.max(image.uniqueBytes, 0), 0),
      safety: "safe",
      bound: "at-least"
    });
  }

  const looseNetworks = unusedNetworks(networks);
  if (looseNetworks.length) {
    suggestions.push({
      target: "networks",
      items: looseNetworks.map((network) => network.name),
      reclaimableBytes: 0,
      safety: "caution",
      bound: "exact"
    });
  }

  const images = unusedImages(disk);
  if (images.length) {
    suggestions.push({
      target: "unused-images",
      items: images.map(imageLabel),
      reclaimableBytes: Math.max(disk.totals.images.reclaimableBytes, 0),
      safety: "caution",
      bound: "exact"
    });
  }

  const stopped = stoppedContainers(containers);
  if (stopped.length) {
    suggestions.push({
      target: "containers",
      items: stopped.map((container) => container.name),
      reclaimableBytes: Math.max(disk.totals.containers.reclaimableBytes, 0),
      safety: "risky",
      bound: "exact"
    });
  }

  const volumes = unusedAnonymousVolumes(disk);
  if (volumes.length) {
    // totals.volumes.reclaimableBytes includes named volumes, so add up anonymous ones instead.
    suggestions.push({
      target: "anonymous-volumes",
      items: volumes.map((volume) => volume.name),
      reclaimableBytes: volumes.reduce((sum, volume) => sum + Math.max(volume.sizeBytes, 0), 0),
      safety: "risky",
      bound: "exact"
    });
  }

  return suggestions;
}

/** Estimated total the one-click suggestions can free, without counting dangling images twice. */
export function totalReclaimable(
  disk: DiskUsage,
  containers: readonly ContainerSummary[],
  networks: readonly NetworkSummary[] = []
): number {
  const plan = cleanupPlan(disk, containers, networks);
  const hasUnusedImages = plan.some((suggestion) => suggestion.target === "unused-images");
  return plan.reduce((sum, suggestion) => {
    if (suggestion.target === "dangling-images" && hasUnusedImages) return sum;
    return sum + suggestion.reclaimableBytes;
  }, 0);
}

/** Read the freed size from prune output. Docker prints `Total reclaimed space:` or `Total:`. */
export function parseReclaimedSpace(output: string): number | null {
  const match = /Total reclaimed space:\s*([^\r\n]+)/iu.exec(output) ?? /^\s*Total:\s*([^\r\n]+)/imu.exec(output);
  if (!match) return null;
  return parseSize(match[1]!.trim());
}

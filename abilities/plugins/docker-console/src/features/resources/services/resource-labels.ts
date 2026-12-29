import type { ContainerSummary, ImageSummary } from "../../../domain/docker-types";
import { imageLabel } from "./cleanup-plan";

/** Shorten the 64-character hex names Docker gives anonymous volumes. */
export function displayVolumeName(name: string): string {
  return /^[0-9a-f]{64}$/iu.test(name) ? `${name.slice(0, 12)}…` : name;
}

export function formatShortDate(value: string, locale: string): string {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return value.slice(0, 10) || "—";
  return new Date(at).toLocaleDateString(locale, { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function imageUsers(image: ImageSummary, containers: readonly ContainerSummary[]): string[] {
  const label = imageLabel(image);
  return containers.filter((container) => container.imageId === image.id || container.image === label).map((container) => container.name);
}

export function volumeUsers(name: string, containers: readonly ContainerSummary[]): string[] {
  return containers.filter((container) => container.mounts.some((mount) => mount.type === "volume" && mount.name === name)).map((container) => container.name);
}

export function networkMembers(containerIds: readonly string[], containers: readonly ContainerSummary[]): string[] {
  const names = new Map(containers.map((container) => [container.id, container.name]));
  return containerIds.map((id) => names.get(id) ?? id.slice(0, 12));
}

export function summarizeNames(names: readonly string[], limit = 2): string {
  if (!names.length) return "";
  if (names.length <= limit) return names.join(", ");
  return `${names.slice(0, limit).join(", ")} +${names.length - limit}`;
}

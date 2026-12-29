import { findContainer } from "../domain/docker-store";
import type { DockerSnapshot } from "../domain/docker-store";
import type { ContainerSummary } from "../domain/docker-types";

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    let diagonal = previous[0]!;
    previous[0] = row;
    for (let column = 1; column <= right.length; column += 1) {
      const above = previous[column]!;
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      previous[column] = Math.min(previous[column]! + 1, previous[column - 1]! + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return previous[right.length]!;
}

/** Closest names first, for "did you mean" hints. */
export function similarNames(names: readonly string[], query: string, limit = 5): string[] {
  const needle = query.trim().replace(/^\//u, "").toLowerCase();
  if (!needle) return [...names].slice(0, limit);
  const scored = names.map((name) => {
    const lower = name.toLowerCase();
    const contains = lower.includes(needle) || needle.includes(lower);
    return { name, score: contains ? 0 : editDistance(needle, lower) };
  });
  return scored
    .filter((entry) => entry.score <= Math.max(3, Math.ceil(needle.length / 2)) || entry.score === 0)
    .sort((left, right) => left.score - right.score || left.name.localeCompare(right.name))
    .slice(0, limit)
    .map((entry) => entry.name);
}

export function resolveContainer(state: DockerSnapshot, reference: string): ContainerSummary | null {
  return findContainer(state.containers, reference);
}

/** True when `folder` is `workingDir`, inside it, or above it (a Compose file may sit in a subfolder). */
export function folderMatches(folder: string, workingDir: string | null): boolean {
  if (!workingDir) return false;
  const left = folder.replace(/\/+$/u, "");
  const right = workingDir.replace(/\/+$/u, "");
  if (!left || !right) return false;
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

export function containerMatchesFolder(container: ContainerSummary, folder: string): boolean {
  if (folderMatches(folder, container.compose?.workingDir ?? null)) return true;
  return (container.compose?.configFiles ?? []).some((file) => {
    const directory = file.replace(/\/[^/]*$/u, "");
    return folderMatches(folder, directory);
  });
}

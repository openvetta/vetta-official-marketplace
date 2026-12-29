import type { ComposeProject, ContainerSummary } from "../../../domain/docker-types";

/** Normalize separators and drop trailing slashes so path boundaries can be compared. */
export function normalizePath(path: string): string {
  const replaced = path.trim().replaceAll("\\", "/").replace(/\/+$/u, "");
  if (replaced) return replaced;
  return path.trim().startsWith("/") ? "/" : "";
}

/** True when both paths are the same or one contains the other on a separator boundary. */
export function isSameOrInside(path: string, parent: string): boolean {
  const child = normalizePath(path);
  const base = normalizePath(parent);
  if (!child || !base) return false;
  if (child === base) return true;
  if (base === "/") return child.startsWith("/");
  return child.startsWith(`${base}/`);
}

function directoryOf(file: string): string | null {
  const normalized = normalizePath(file);
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return null;
  return slash === 0 ? "/" : normalized.slice(0, slash);
}

function candidatePaths(container: ContainerSummary): string[] {
  const compose = container.compose;
  if (!compose) return [];
  const paths: string[] = [];
  if (compose.workingDir) paths.push(compose.workingDir);
  for (const file of compose.configFiles) {
    const directory = directoryOf(file);
    if (directory) paths.push(directory);
  }
  return paths;
}

interface Match {
  tier: number;
  /** Higher wins within a tier. */
  score: number;
}

/**
 * 0: exact cwd match, 1: cwd is inside the candidate path, 2: candidate path is inside cwd.
 * Closer paths win: deeper ancestors beat shallow ones, shallow children beat deep ones.
 */
function rank(cwd: string, candidate: string): Match | null {
  const target = normalizePath(cwd);
  const path = normalizePath(candidate);
  if (!target || !path) return null;
  if (target === path) return { tier: 0, score: path.length };
  if (isSameOrInside(target, path)) return { tier: 1, score: path.length };
  if (isSameOrInside(path, target)) return { tier: 2, score: -path.length };
  return null;
}

/** Negative when `left` is a better match than `right`. */
function compareMatch(left: Match, right: Match): number {
  if (left.tier !== right.tier) return left.tier - right.tier;
  return right.score - left.score;
}

/**
 * Find the Compose project that owns `cwd`. Compose files may sit in a subdirectory of the
 * project, and the conversation may be opened in a folder inside the project's working directory.
 */
export function matchProject(cwd: string | null, containers: readonly ContainerSummary[]): ComposeProject | null {
  if (!cwd) return null;
  const projects = new Map<string, { project: ComposeProject; best: Match | null }>();
  for (const container of containers) {
    const compose = container.compose;
    if (!compose) continue;
    let entry = projects.get(compose.project);
    if (!entry) {
      entry = {
        project: {
          name: compose.project,
          workingDir: compose.workingDir,
          configFiles: compose.configFiles,
          environmentFiles: compose.environmentFiles,
          containers: []
        },
        best: null
      };
      projects.set(compose.project, entry);
    }
    entry.project.containers.push(container);
    for (const candidate of candidatePaths(container)) {
      const match = rank(cwd, candidate);
      if (match && (!entry.best || compareMatch(match, entry.best) < 0)) entry.best = match;
    }
  }
  let winner: { project: ComposeProject; best: Match } | null = null;
  for (const entry of projects.values()) {
    if (!entry.best) continue;
    if (!winner || compareMatch(entry.best, winner.best) < 0
      || (compareMatch(entry.best, winner.best) === 0 && entry.project.name.localeCompare(winner.project.name) < 0)) {
      winner = { project: entry.project, best: entry.best };
    }
  }
  if (!winner) return null;
  winner.project.containers.sort((left, right) => left.name.localeCompare(right.name));
  return winner.project;
}

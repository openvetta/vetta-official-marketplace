import { trimTrailingSeparators } from "../shared/state/platform";
import type { GhClient } from "./gh-client";

/** `git@github.com:o/n.git`, `https://github.com/o/n(.git)`, `ssh://git@github.com/o/n` → `o/n` (lower-cased). */
export function parseGithubRemote(url: string): string | null {
    const match = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
    if (!match?.[1] || !match[2]) return null;
    return `${match[1]}/${match[2]}`.toLowerCase();
}

export function normalizeRepo(repo: string): string {
    return repo.trim().toLowerCase();
}

/** The GitHub repository a local directory clones, or `null` when it is not a GitHub checkout. */
export async function repoAtPath(gh: GhClient, path: string): Promise<string | null> {
    const remotes = await gh.git(["remote", "-v"], path);
    if (!remotes) return null;
    // Prefer `origin`, fall back to the first GitHub remote (forks often keep upstream as well).
    const lines = remotes.split("\n");
    const ordered = [...lines.filter((line) => line.startsWith("origin")), ...lines];
    for (const line of ordered) {
        const url = line.split(/\s+/)[1];
        const repo = url ? parseGithubRemote(url) : null;
        if (repo) return repo;
    }
    return null;
}

/** Whether `path` is a clone of `repo` (any of its remotes). */
export async function pathMatchesRepo(gh: GhClient, path: string, repo: string): Promise<boolean> {
    const remotes = await gh.git(["remote", "-v"], path);
    if (!remotes) return false;
    const wanted = normalizeRepo(repo);
    return remotes.split("\n").some((line) => {
        const url = line.split(/\s+/)[1];
        return url ? parseGithubRemote(url) === wanted : false;
    });
}

/** Scans code roots for GitHub clones: `owner/name` → local path (first hit wins). */
export async function scanCodeRoots(gh: GhClient, roots: readonly string[]): Promise<Record<string, string>> {
    const found: Record<string, string> = {};
    for (const root of roots) {
        const dirs = await gh.findGitDirs(root);
        const repos = await Promise.all(dirs.map(async (dir) => [dir, await repoAtPath(gh, dir)] as const));
        for (const [dir, repo] of repos) if (repo && !found[repo]) found[repo] = dir;
    }
    return found;
}

export type FolderCheck =
    | { kind: "match" }
    | { kind: "missing" }
    | { kind: "not-git" }
    | { kind: "other-repo"; repo: string | null };

/** Whether `path` can host work on `repo`: it must exist and be a clone of exactly that repository. */
export async function checkRepoFolder(gh: GhClient, path: string, repo: string): Promise<FolderCheck> {
    if (!(await gh.directoryExists(path))) return { kind: "missing" };
    if (await pathMatchesRepo(gh, path, repo)) return { kind: "match" };
    const remotes = await gh.git(["remote", "-v"], path);
    if (remotes === null) return { kind: "not-git" };
    return { kind: "other-repo", repo: await repoAtPath(gh, path) };
}

/** `parent/name` for a clone of `owner/name`. */
export function cloneTarget(parent: string, repo: string): string {
    const name = repo.split("/")[1] ?? repo;
    return `${trimTrailingSeparators(parent)}/${name}`;
}

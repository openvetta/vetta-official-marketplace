import type { GhClient } from "./gh-client";

/** What the working copy looks like right now. */
export interface BranchStatus {
    name: string;
    upstream: string | null;
    /** Commits on this branch not yet on its upstream; `null` without an upstream. */
    ahead: number | null;
    behind: number | null;
    /** Changed, staged or untracked files. */
    changed: number;
    lastCommit: { subject: string; at: string } | null;
}

/** Parses `git status --porcelain=v2 --branch`. */
export function parseStatusV2(output: string): Omit<BranchStatus, "lastCommit"> | null {
    let name: string | null = null;
    let upstream: string | null = null;
    let ahead: number | null = null;
    let behind: number | null = null;
    let changed = 0;
    for (const line of output.split("\n")) {
        if (!line) continue;
        if (line.startsWith("# branch.head ")) name = line.slice(14).trim();
        else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18).trim();
        else if (line.startsWith("# branch.ab ")) {
            const match = /\+(\d+) -(\d+)/.exec(line);
            if (match) {
                ahead = Number(match[1]);
                behind = Number(match[2]);
            }
        } else if (!line.startsWith("#")) changed += 1;
    }
    // Detached HEAD has no branch to talk about.
    if (!name || name === "(detached)") return null;
    return { name, upstream, ahead, behind, changed };
}

export async function fetchBranchStatus(gh: GhClient, cwd: string): Promise<BranchStatus | null> {
    const [status, log] = await Promise.all([
        gh.git(["status", "--porcelain=v2", "--branch"], cwd),
        gh.git(["log", "-1", "--format=%s%x1f%cI"], cwd),
    ]);
    const parsed = status === null ? null : parseStatusV2(status);
    if (!parsed) return null;
    const [subject, at] = (log ?? "").split("\x1f");
    return { ...parsed, lastCommit: subject && at ? { subject, at: at.trim() } : null };
}

/** The most useful next step for a branch without a pull request. */
export type BranchSuggestion = "commit-and-pr" | "pull" | "push-and-pr" | "create-pr" | "clean";

export function suggestForBranch(status: BranchStatus, defaultBranch: string | null): BranchSuggestion {
    const onDefault = defaultBranch !== null && status.name === defaultBranch;
    if (status.changed > 0) return "commit-and-pr";
    if ((status.behind ?? 0) > 0) return "pull";
    if (onDefault) return "clean";
    if (status.upstream === null || (status.ahead ?? 0) > 0) return status.upstream === null ? "push-and-pr" : "create-pr";
    return "create-pr";
}

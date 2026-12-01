import type { GhClient } from "./gh-client";

export type MergeMethod = "squash" | "merge" | "rebase";

/** One write the user confirmed in the detail pane. Every variant maps to a single gh command. */
export type WriteAction =
    | { type: "approve"; body?: string }
    | { type: "request-changes"; body: string }
    | { type: "comment"; body: string }
    | { type: "merge"; method: MergeMethod; deleteBranch: boolean }
    | { type: "add-labels"; labels: string[] }
    | { type: "close" }
    | { type: "reopen" }
    | { type: "ready" };

export interface WriteTarget {
    kind: "pr" | "issue";
    repo: string;
    number: number;
}

/** The exact argv for an action, so tests and the confirmation dialog agree on what will run. */
export function writeActionArgs(target: WriteTarget, action: WriteAction): string[] {
    const ref = [String(target.number), "-R", target.repo];
    const noun = target.kind === "pr" ? "pr" : "issue";
    switch (action.type) {
        case "approve":
            return ["pr", "review", ...ref, "--approve", ...(action.body?.trim() ? ["-b", action.body] : [])];
        case "request-changes":
            return ["pr", "review", ...ref, "--request-changes", "-b", action.body];
        case "comment":
            return [noun, "comment", ...ref, "-b", action.body];
        case "merge":
            return ["pr", "merge", ...ref, `--${action.method}`, ...(action.deleteBranch ? ["--delete-branch"] : [])];
        case "add-labels":
            return [noun, "edit", ...ref, "--add-label", action.labels.join(",")];
        case "close":
            return [noun, "close", ...ref];
        case "reopen":
            return [noun, "reopen", ...ref];
        case "ready":
            return ["pr", "ready", ...ref];
    }
}

export async function runWriteAction(gh: GhClient, target: WriteTarget, action: WriteAction): Promise<void> {
    if (target.kind === "issue" && (action.type === "approve" || action.type === "request-changes" || action.type === "merge" || action.type === "ready")) {
        throw new Error(`${action.type} only applies to pull requests`);
    }
    await gh.gh(writeActionArgs(target, action));
}

export interface RepoLabel {
    name: string;
    color: string;
}

export async function listRepoLabels(gh: GhClient, repo: string): Promise<RepoLabel[]> {
    const stdout = await gh.gh(["label", "list", "-R", repo, "--json", "name,color", "--limit", "100"]);
    const parsed = JSON.parse(stdout) as unknown;
    return Array.isArray(parsed)
        ? parsed.filter((label): label is RepoLabel => typeof label?.name === "string").map((label) => ({ name: label.name, color: String(label.color ?? "") }))
        : [];
}

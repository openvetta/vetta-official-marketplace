import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { WorkItem } from "../domain/github-types";
import { attentionItems, communityBuckets, type InboxSnapshot } from "../domain/inbox";
import type { WorkbenchStore } from "../domain/workbench-store";

interface InboxInput {
    refresh?: boolean;
    repo?: string;
}

/** Results younger than this are reused instead of calling GitHub again. */
const FRESH_MS = 2 * 60_000;

function line(item: WorkItem): Record<string, unknown> {
    return {
        ref: `${item.repo}#${item.number}`,
        type: item.kind,
        title: item.title,
        url: item.url,
        author: item.author,
        updated: item.updatedAt,
        ...(item.kind === "pr"
            ? { draft: item.isDraft || undefined, ci: item.ci ?? undefined, review: item.reviewDecision ?? undefined }
            : {}),
        labels: item.labels.length ? item.labels.map((label) => label.name) : undefined,
    };
}

export function summarizeInbox(snapshot: InboxSnapshot, staleDays: number, repo?: string): Record<string, unknown> {
    const match = (item: WorkItem) => !repo || item.repo.toLowerCase() === repo.toLowerCase();
    const attention = attentionItems(snapshot).filter((entry) => match(entry.item));
    const community = communityBuckets(snapshot, staleDays);
    return {
        viewer: snapshot.viewer,
        fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
        needsMe: attention.map((entry) => ({ ...line(entry.item), reasons: entry.reasons })),
        communityContributions: community.contributions.filter(match).map(line),
        staleOver: { days: staleDays, items: community.stale.filter(match).map(line) },
        openOnBoard: { shown: snapshot.board.filter(match).length, total: repo ? undefined : snapshot.boardTotal },
    };
}

export function githubInboxTool(store: WorkbenchStore): PluginAgentToolRegistration<InboxInput> {
    return {
        id: "github_inbox",
        name: "github_inbox",
        label: "%tool.inbox.label%",
        description: [
            "Returns the user's GitHub to-do list from the GitHub Workbench: PRs waiting for their review, their own PRs with failing CI, requested changes or approval, issues and PRs that mention them or are assigned to them, outside contributors' open PRs/issues, and items with no activity for a while — each with link, author, CI and review state.",
            "Use it when the user asks what needs their attention on GitHub, wants a GitHub digest or morning report, or asks which PRs/issues are waiting on them.",
            "Do not use it to read one PR's diff, comments or checks in depth, or to post, approve or merge — use the gh CLI for that.",
        ].join(" "),
        parameters: {
            type: "object",
            properties: {
                refresh: { type: "boolean", description: "Fetch fresh data from GitHub instead of reusing a result from the last two minutes." },
                repo: { type: "string", description: "Only include items from this repository (owner/name)." },
            },
            additionalProperties: false,
        },
        scope_use: ["conversation", "project", "automation", "im-claw"],
        timeoutMs: 90_000,
        handler: async ({ trigger: { input } }) => {
            await store.load();
            const current = store.getState().snapshot;
            const stale = !current || Date.now() - current.fetchedAt > FRESH_MS;
            const snapshot = input?.refresh || stale ? ((await store.refresh()) ?? current) : current;
            if (!snapshot) {
                const connection = store.getState().connection;
                return {
                    error:
                        connection.kind === "not-installed"
                            ? "GitHub CLI (gh) is not installed. Ask the user to install it (e.g. `brew install gh`) and run `gh auth login`."
                            : connection.kind === "command-disabled"
                              ? "Running the GitHub CLI is turned off for the GitHub Workbench plugin. Ask the user to switch on the gh command in Vetta under Abilities → Installed → GitHub Workbench → Commands."
                              : connection.kind === "not-authenticated"
                              ? "GitHub CLI is not logged in. Ask the user to run `gh auth login` in a terminal."
                              : `Could not load GitHub data: ${connection.kind === "error" ? connection.message : "unknown error"}`,
                };
            }
            return summarizeInbox(snapshot, store.getState().settings.staleDays, input?.repo);
        },
    };
}

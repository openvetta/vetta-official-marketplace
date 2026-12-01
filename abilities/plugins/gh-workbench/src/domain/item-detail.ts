import type { GhClient } from "./gh-client";
import { DETAIL_QUERY } from "./github-queries";

export type CheckOutcome = "success" | "failure" | "pending" | "skipped" | "neutral";

export interface CheckEntry {
    name: string;
    outcome: CheckOutcome;
    url: string | null;
}

export interface CommentEntry {
    author: string | null;
    body: string;
    createdAt: string;
    url: string;
}

export interface ReviewEntry {
    author: string | null;
    state: string;
    submittedAt: string | null;
}

export interface FileEntry {
    path: string;
    additions: number;
    deletions: number;
}

/** Everything the detail pane shows for one PR or issue. */
export interface ItemDetail {
    kind: "pr" | "issue";
    repo: string;
    number: number;
    title: string;
    url: string;
    body: string;
    state: string;
    /** When and by whom it was closed or merged; `null` while open. */
    closedAt: string | null;
    closedBy: string | null;
    mergedAt: string | null;
    mergedBy: string | null;
    /** Issues only: COMPLETED, NOT_PLANNED or DUPLICATE. */
    stateReason: string | null;
    viewerPermission: string | null;
    isDraft: boolean;
    mergeable: string | null;
    reviewDecision: string | null;
    headRef: string | null;
    baseRef: string | null;
    checks: CheckEntry[];
    reviews: ReviewEntry[];
    comments: CommentEntry[];
    commentTotal: number;
    files: FileEntry[];
    fileTotal: number;
    assignees: string[];
}

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asString = (value: unknown): string | null => (typeof value === "string" ? value : null);
const asNumber = (value: unknown): number => (typeof value === "number" ? value : 0);
const nodes = (value: unknown): Json[] => asArray(asObject(value).nodes).map(asObject);

export function splitRepo(repo: string): { owner: string; name: string } {
    const [owner = "", name = ""] = repo.split("/");
    return { owner, name };
}

function checkOutcome(entry: Json): CheckOutcome {
    if (entry.__typename === "StatusContext") {
        const state = asString(entry.state);
        if (state === "SUCCESS") return "success";
        if (state === "FAILURE" || state === "ERROR") return "failure";
        return "pending";
    }
    if (asString(entry.status) !== "COMPLETED") return "pending";
    switch (asString(entry.conclusion)) {
        case "SUCCESS":
            return "success";
        case "SKIPPED":
            return "skipped";
        case "NEUTRAL":
            return "neutral";
        default:
            return "failure";
    }
}

export function parseChecks(rollup: unknown): CheckEntry[] {
    return nodes(asObject(rollup).contexts).map((entry) => ({
        name: asString(entry.name) ?? asString(entry.context) ?? "check",
        outcome: checkOutcome(entry),
        url: asString(entry.detailsUrl) ?? asString(entry.targetUrl),
    }));
}

function parseComments(value: unknown): CommentEntry[] {
    return nodes(value).map((comment) => ({
        author: asString(asObject(comment.author).login),
        body: asString(comment.body) ?? "",
        createdAt: asString(comment.createdAt) ?? "",
        url: asString(comment.url) ?? "",
    }));
}

export async function fetchItemDetail(gh: GhClient, repo: string, number: number): Promise<ItemDetail> {
    const { owner, name } = splitRepo(repo);
    const data = await gh.graphql<{ repository: Json | null }>(DETAIL_QUERY, { owner, name, number });
    const repository = asObject(data.repository);
    const node = asObject(repository.issueOrPullRequest);
    if (!node.__typename) throw new Error(`${repo}#${number} was not found`);
    const isPr = node.__typename === "PullRequest";
    const commit = asObject(asObject(nodes(node.commits)[0]).commit);
    const closedEvent = nodes(node.closedEvents)[0] ?? {};
    return {
        kind: isPr ? "pr" : "issue",
        repo,
        number,
        title: asString(node.title) ?? "",
        url: asString(node.url) ?? "",
        body: asString(node.body) ?? "",
        state: asString(node.state) ?? "OPEN",
        closedAt: asString(node.closedAt),
        closedBy: asString(asObject(closedEvent.actor).login),
        mergedAt: asString(node.mergedAt),
        mergedBy: asString(asObject(node.mergedBy).login),
        stateReason: asString(node.stateReason),
        viewerPermission: asString(repository.viewerPermission),
        isDraft: node.isDraft === true,
        mergeable: asString(node.mergeable),
        reviewDecision: asString(node.reviewDecision),
        headRef: asString(node.headRefName),
        baseRef: asString(node.baseRefName),
        checks: isPr ? parseChecks(commit.statusCheckRollup) : [],
        reviews: nodes(node.latestReviews).map((review) => ({
            author: asString(asObject(review.author).login),
            state: asString(review.state) ?? "",
            submittedAt: asString(review.submittedAt),
        })),
        comments: parseComments(node.comments),
        commentTotal: asNumber(asObject(node.comments).totalCount),
        files: nodes(node.files).map((file) => ({
            path: asString(file.path) ?? "",
            additions: asNumber(file.additions),
            deletions: asNumber(file.deletions),
        })),
        fileTotal: asNumber(asObject(node.files).totalCount),
        assignees: nodes(node.assignees)
            .map((assignee) => asString(assignee.login))
            .filter((login): login is string => login !== null),
    };
}

/** Whether the viewer may approve, merge, label or close in this repository. */
export function canWrite(permission: string | null): boolean {
    return permission === "ADMIN" || permission === "MAINTAIN" || permission === "WRITE" || permission === "TRIAGE";
}

export function canMerge(permission: string | null): boolean {
    return permission === "ADMIN" || permission === "MAINTAIN" || permission === "WRITE";
}

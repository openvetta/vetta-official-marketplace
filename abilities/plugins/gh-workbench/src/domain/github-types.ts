import { z } from "zod";

/** GitHub's author association: who the author is relative to the repository. */
export const AuthorAssociationSchema = z.enum([
    "COLLABORATOR",
    "CONTRIBUTOR",
    "FIRST_TIMER",
    "FIRST_TIME_CONTRIBUTOR",
    "MANNEQUIN",
    "MEMBER",
    "NONE",
    "OWNER",
]);
export type AuthorAssociation = z.infer<typeof AuthorAssociationSchema>;

/** Rolled-up CI state of a PR head commit; `null` when the commit has no checks. */
export type CiState = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED" | null;
export type ReviewDecision = "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;

const LabelSchema = z.object({ name: z.string(), color: z.string() });
const AuthorSchema = z.object({ login: z.string(), avatarUrl: z.string().optional() }).nullable();

const ItemBase = {
    number: z.number(),
    /** Optional so older cached snapshots and minimal fixtures still parse; missing means open. */
    state: z.string().optional(),
    closedAt: z.string().nullable().optional(),
    title: z.string(),
    url: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    authorAssociation: AuthorAssociationSchema.catch("NONE"),
    author: AuthorSchema,
    repository: z.object({ nameWithOwner: z.string() }),
    labels: z.object({ nodes: z.array(LabelSchema) }),
    comments: z.object({ totalCount: z.number() }),
};

const RawPullRequestSchema = z.object({
    __typename: z.literal("PullRequest"),
    ...ItemBase,
    isDraft: z.boolean(),
    reviewDecision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]).nullable(),
    additions: z.number(),
    deletions: z.number(),
    changedFiles: z.number(),
    headRefName: z.string(),
    baseRefName: z.string(),
    commits: z.object({
        nodes: z.array(
            z.object({
                commit: z.object({
                    statusCheckRollup: z.object({ state: z.string() }).nullable(),
                }),
            }),
        ),
    }),
});

const RawIssueSchema = z.object({ __typename: z.literal("Issue"), ...ItemBase, stateReason: z.string().nullable().optional() });

/** A search node: PRs and issues we understand; anything else (empty nodes from deleted items) is dropped. */
export const RawSearchNodeSchema = z.union([RawPullRequestSchema, RawIssueSchema, z.object({}).passthrough()]);

export type RawPullRequest = z.infer<typeof RawPullRequestSchema>;
export type RawIssue = z.infer<typeof RawIssueSchema>;

/** Where an item stands: still open, closed, or (PRs only) merged. */
export type ItemState = "open" | "closed" | "merged";
/** Why an issue was closed; `null` for PRs, open issues and old data. */
export type CloseReason = "completed" | "not-planned" | "duplicate" | null;

export interface Label {
    name: string;
    color: string;
}

/** One PR or issue as shown in lists. */
export interface WorkItem {
    kind: "pr" | "issue";
    state: ItemState;
    closedAt: string | null;
    closeReason: CloseReason;
    /** `owner/name#number`, unique across repositories. */
    key: string;
    repo: string;
    number: number;
    title: string;
    url: string;
    author: string | null;
    authorAvatar: string | null;
    authorAssociation: AuthorAssociation;
    createdAt: string;
    updatedAt: string;
    labels: Label[];
    comments: number;
    isDraft: boolean;
    reviewDecision: ReviewDecision;
    ci: CiState;
    additions: number;
    deletions: number;
    changedFiles: number;
    headRef: string | null;
    baseRef: string | null;
}

export function itemKey(repo: string, number: number): string {
    return `${repo}#${number}`;
}

const CI_STATES = new Set(["SUCCESS", "FAILURE", "ERROR", "PENDING", "EXPECTED"]);

export function toWorkItem(node: unknown): WorkItem | null {
    const pr = RawPullRequestSchema.safeParse(node);
    if (pr.success) {
        const raw = pr.data;
        const ciRaw = raw.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null;
        return {
            ...base(raw),
            kind: "pr",
            state: itemState(raw.state),
            closeReason: null,
            isDraft: raw.isDraft,
            reviewDecision: raw.reviewDecision,
            ci: ciRaw && CI_STATES.has(ciRaw) ? (ciRaw as CiState) : null,
            additions: raw.additions,
            deletions: raw.deletions,
            changedFiles: raw.changedFiles,
            headRef: raw.headRefName,
            baseRef: raw.baseRefName,
        };
    }
    const issue = RawIssueSchema.safeParse(node);
    if (issue.success) {
        return {
            ...base(issue.data),
            kind: "issue",
            state: itemState(issue.data.state) === "closed" ? "closed" : "open",
            closeReason: closeReason(issue.data.stateReason),
            isDraft: false,
            reviewDecision: null,
            ci: null,
            additions: 0,
            deletions: 0,
            changedFiles: 0,
            headRef: null,
            baseRef: null,
        };
    }
    return null;
}

function base(raw: RawIssue | RawPullRequest) {
    const repo = raw.repository.nameWithOwner;
    return {
        key: itemKey(repo, raw.number),
        repo,
        number: raw.number,
        title: raw.title,
        url: raw.url,
        author: raw.author?.login ?? null,
        authorAvatar: raw.author?.avatarUrl ?? null,
        authorAssociation: raw.authorAssociation,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
        closedAt: raw.closedAt ?? null,
        labels: raw.labels.nodes,
        comments: raw.comments.totalCount,
    };
}

function itemState(raw: string | undefined): ItemState {
    if (raw === "MERGED") return "merged";
    if (raw === "CLOSED") return "closed";
    return "open";
}

function closeReason(raw: string | null | undefined): CloseReason {
    if (raw === "COMPLETED") return "completed";
    if (raw === "NOT_PLANNED") return "not-planned";
    if (raw === "DUPLICATE") return "duplicate";
    return null;
}

/** Fills fields added after 0.1.0 so cached snapshots from older versions keep working. */
export function normalizeWorkItem(item: WorkItem): WorkItem {
    return { ...item, state: item.state ?? "open", closedAt: item.closedAt ?? null, closeReason: item.closeReason ?? null };
}

/** Outside contributors: people who are not owners, members or collaborators of the repository. */
export function isCommunityAuthor(association: AuthorAssociation): boolean {
    return association === "FIRST_TIME_CONTRIBUTOR" || association === "FIRST_TIMER" || association === "CONTRIBUTOR" || association === "NONE";
}

export function isCiFailing(ci: CiState): boolean {
    return ci === "FAILURE" || ci === "ERROR";
}

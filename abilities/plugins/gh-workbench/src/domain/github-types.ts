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

const RawIssueSchema = z.object({ __typename: z.literal("Issue"), ...ItemBase });

/** A search node: PRs and issues we understand; anything else (empty nodes from deleted items) is dropped. */
export const RawSearchNodeSchema = z.union([RawPullRequestSchema, RawIssueSchema, z.object({}).passthrough()]);

export type RawPullRequest = z.infer<typeof RawPullRequestSchema>;
export type RawIssue = z.infer<typeof RawIssueSchema>;

export interface Label {
    name: string;
    color: string;
}

/** One PR or issue as shown in lists. */
export interface WorkItem {
    kind: "pr" | "issue";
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
        labels: raw.labels.nodes,
        comments: raw.comments.totalCount,
    };
}

/** Outside contributors: people who are not owners, members or collaborators of the repository. */
export function isCommunityAuthor(association: AuthorAssociation): boolean {
    return association === "FIRST_TIME_CONTRIBUTOR" || association === "FIRST_TIMER" || association === "CONTRIBUTOR" || association === "NONE";
}

export function isCiFailing(ci: CiState): boolean {
    return ci === "FAILURE" || ci === "ERROR";
}

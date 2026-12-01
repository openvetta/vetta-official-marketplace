import type { GhClient } from "./gh-client";
import { REPO_SEARCH_QUERY } from "./github-queries";
import { toWorkItem, type WorkItem } from "./github-types";

export type StateFilter = "open" | "closed" | "all";
export type KindFilter = "all" | "pr" | "issue";
/** `me` = assigned to the viewer, `none` = nobody is assigned. */
export type AssigneeFilter = "any" | "me" | "none";
export type SortOrder = "updated" | "created" | "comments";

/** Everything the repository browser can filter on; each maps to a GitHub search qualifier. */
export interface RepoFilter {
    state: StateFilter;
    kind: KindFilter;
    /** Exact label name, or `null` for any label. */
    label: string | null;
    assignee: AssigneeFilter;
    /** Only items the viewer opened. */
    mine: boolean;
    sort: SortOrder;
    /** Free text; GitHub search syntax (`author:x`, `milestone:y`…) passes through. */
    text: string;
}

export const DEFAULT_REPO_FILTER: RepoFilter = {
    state: "open",
    kind: "all",
    label: null,
    assignee: "any",
    mine: false,
    sort: "updated",
    text: "",
};

/** GitHub search returns at most this many results for one query, however far you page. */
export const SEARCH_RESULT_CAP = 1000;
export const PAGE_SIZE = 25;

/** Quotes a qualifier value when it contains spaces or quotes (labels like "good first issue"). */
function quote(value: string): string {
    return /[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

/** The GitHub search string for a repository and filter. Pure, so tests and caches share it. */
export function repoSearchQuery(repo: string, filter: RepoFilter): string {
    const parts = [`repo:${repo}`];
    if (filter.state !== "all") parts.push(`is:${filter.state}`);
    if (filter.kind !== "all") parts.push(`is:${filter.kind}`);
    if (filter.label) parts.push(`label:${quote(filter.label)}`);
    if (filter.assignee === "me") parts.push("assignee:@me");
    if (filter.assignee === "none") parts.push("no:assignee");
    if (filter.mine) parts.push("author:@me");
    parts.push(`sort:${filter.sort}-desc`);
    const text = filter.text.trim();
    if (text) parts.push(text);
    return parts.join(" ");
}

/** How many filters differ from the defaults (state and text excluded), for a badge on the filter button. */
export function activeFilterCount(filter: RepoFilter): number {
    return [filter.kind !== "all", filter.label !== null, filter.assignee !== "any", filter.mine, filter.sort !== "updated"].filter(Boolean).length;
}

export interface SearchPage {
    items: WorkItem[];
    total: number;
    endCursor: string | null;
    hasNextPage: boolean;
}

interface SearchResponse {
    search: {
        issueCount: number;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
        nodes: unknown[];
    };
}

/** One page of search results; pass the previous page's `endCursor` to continue. */
export async function fetchSearchPage(gh: GhClient, query: string, after: string | null = null, first = PAGE_SIZE): Promise<SearchPage> {
    const variables: Record<string, string | number> = { q: query, first };
    if (after) variables.after = after;
    const data = await gh.graphql<SearchResponse>(REPO_SEARCH_QUERY, variables);
    const items = data.search.nodes.map(toWorkItem).filter((item): item is WorkItem => item !== null);
    return {
        items,
        total: data.search.issueCount,
        endCursor: data.search.pageInfo?.endCursor ?? null,
        // GitHub stops paging at the result cap even when issueCount is higher.
        hasNextPage: data.search.pageInfo?.hasNextPage === true,
    };
}

/** Repository-wide open / closed / all counts for a kind, from the overview's totals. */
export function stateCounts(
    stats: { openIssues: number; closedIssues: number; openPullRequests: number; mergedPullRequests: number; closedPullRequests: number },
    kind: KindFilter,
): Record<StateFilter, number> {
    const prs = kind !== "issue";
    const issues = kind !== "pr";
    const open = (prs ? stats.openPullRequests : 0) + (issues ? stats.openIssues : 0);
    const closed = (prs ? stats.mergedPullRequests + stats.closedPullRequests : 0) + (issues ? stats.closedIssues : 0);
    return { open, closed, all: open + closed };
}

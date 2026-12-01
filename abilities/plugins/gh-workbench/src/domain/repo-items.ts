import type { GhClient } from "./gh-client";
import { REPO_OVERVIEW_QUERY } from "./github-queries";
import { toWorkItem, type Label, type WorkItem } from "./github-types";
import { splitRepo } from "./item-detail";

/** Headline numbers and facts about a repository. */
export interface RepoStats {
    description: string | null;
    url: string;
    homepage: string | null;
    stars: number;
    forks: number;
    watchers: number;
    openIssues: number;
    closedIssues: number;
    openPullRequests: number;
    mergedPullRequests: number;
    closedPullRequests: number;
    discussions: number;
    defaultBranch: string | null;
    language: { name: string; color: string | null } | null;
    license: string | null;
    latestRelease: { tag: string; publishedAt: string | null; url: string } | null;
    pushedAt: string | null;
    isPrivate: boolean;
    isFork: boolean;
    viewerHasStarred: boolean;
}

/** What the side panel and the repository view show above the item list. */
export interface RepoOverview {
    repo: string;
    stats: RepoStats | null;
    /** The repository's labels, for the label filter. */
    labels: Label[];
    /** Open PR whose head is the folder's current branch, if any. */
    branchPr: WorkItem | null;
    fetchedAt: number;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" ? value : 0);
const count = (value: unknown): number => num(obj(value).totalCount);

export function parseRepoStats(raw: unknown): RepoStats | null {
    const repo = obj(raw);
    if (typeof repo.url !== "string") return null;
    const language = obj(repo.primaryLanguage);
    const license = obj(repo.licenseInfo);
    const release = obj(repo.latestRelease);
    return {
        description: str(repo.description),
        url: repo.url,
        homepage: str(repo.homepageUrl),
        stars: num(repo.stargazerCount),
        forks: num(repo.forkCount),
        watchers: count(repo.watchers),
        openIssues: count(repo.openIssues),
        closedIssues: count(repo.closedIssues),
        openPullRequests: count(repo.openPullRequests),
        mergedPullRequests: count(repo.mergedPullRequests),
        closedPullRequests: count(repo.closedPullRequests),
        discussions: count(repo.discussions),
        defaultBranch: str(obj(repo.defaultBranchRef).name),
        language: str(language.name) ? { name: String(language.name), color: str(language.color) } : null,
        // GitHub reports "NOASSERTION" for licenses it cannot classify.
        license: str(license.spdxId) && license.spdxId !== "NOASSERTION" ? String(license.spdxId) : str(license.name),
        latestRelease: str(release.tagName) ? { tag: String(release.tagName), publishedAt: str(release.publishedAt), url: str(release.url) ?? "" } : null,
        pushedAt: str(repo.pushedAt),
        isPrivate: repo.isPrivate === true,
        isFork: repo.isFork === true,
        viewerHasStarred: repo.viewerHasStarred === true,
    };
}

/**
 * Stats, labels and the current branch's open PR in one request (a few rate-limit points).
 * `branch` is the folder's checked-out branch; `null` skips the PR lookup.
 */
export async function fetchRepoOverview(gh: GhClient, repo: string, branch: string | null, now = Date.now()): Promise<RepoOverview> {
    const { owner, name } = splitRepo(repo);
    const data = await gh.graphql<{ repository: unknown }>(REPO_OVERVIEW_QUERY, { owner, name, head: branch ?? "" });
    const repository = obj(data.repository);
    if (!data.repository) throw new Error(`Could not resolve to a Repository with the name '${repo}'.`);
    const labels = (Array.isArray(obj(repository.labels).nodes) ? (obj(repository.labels).nodes as unknown[]) : [])
        .map(obj)
        .filter((label) => typeof label.name === "string")
        .map((label) => ({ name: String(label.name), color: str(label.color) ?? "" }));
    const branchPr = branch ? (((obj(repository.branchPr).nodes as unknown[] | undefined) ?? []).map(toWorkItem).find((item) => item !== null) ?? null) : null;
    return { repo, stats: parseRepoStats(repository), labels, branchPr, fetchedAt: now };
}

/** 1234 → "1.2k", 1_250_000 → "1.3m"; exact below a thousand. */
export function compactNumber(value: number, locale: string): string {
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

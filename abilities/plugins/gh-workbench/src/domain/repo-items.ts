import type { GhClient } from "./gh-client";
import { REPO_QUERY } from "./github-queries";
import { toWorkItem, type WorkItem } from "./github-types";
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
    openPullRequests: number;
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

export interface RepoItems {
    repo: string;
    stats: RepoStats | null;
    items: WorkItem[];
    total: number;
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
        openPullRequests: count(repo.openPullRequests),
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

/** Repository stats plus its open PRs and issues, most recently updated first. */
export async function fetchRepoItems(gh: GhClient, repo: string, now = Date.now()): Promise<RepoItems> {
    const { owner, name } = splitRepo(repo);
    const data = await gh.graphql<{ repository: unknown; search: { issueCount: number; nodes: unknown[] } }>(REPO_QUERY, {
        q: `repo:${repo} is:open archived:false sort:updated-desc`,
        owner,
        name,
    });
    const items = data.search.nodes.map(toWorkItem).filter((item): item is WorkItem => item !== null);
    return { repo, stats: parseRepoStats(data.repository), items, total: data.search.issueCount, fetchedAt: now };
}

/** The PR whose head branch is the folder's current branch, if any. */
export function branchPullRequest(items: readonly WorkItem[], branch: string | null): WorkItem | null {
    if (!branch) return null;
    return items.find((item) => item.kind === "pr" && item.headRef === branch) ?? null;
}

/** 1234 → "1.2k", 1_250_000 → "1.3m"; exact below a thousand. */
export function compactNumber(value: number, locale: string): string {
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

import type { WorkItem } from "../../../domain/github-types";
import type { RepoOverview } from "../../../domain/repo-items";

/** Every page loaded so far for one search string. */
export interface SearchResult {
    query: string;
    items: WorkItem[];
    total: number;
    endCursor: string | null;
    hasNextPage: boolean;
    fetchedAt: number;
}

const SEARCH_LIMIT = 40;
const OVERVIEW_LIMIT = 20;

/** A small insertion-ordered LRU: reading an entry makes it the newest. */
class Lru<V> {
    private readonly map = new Map<string, V>();
    constructor(private readonly limit: number) {}

    get(key: string): V | undefined {
        const value = this.map.get(key);
        if (value === undefined) return undefined;
        this.map.delete(key);
        this.map.set(key, value);
        return value;
    }

    set(key: string, value: V): void {
        this.map.delete(key);
        this.map.set(key, value);
        while (this.map.size > this.limit) {
            const oldest = this.map.keys().next().value;
            if (oldest === undefined) break;
            this.map.delete(oldest);
        }
    }

    deleteWhere(test: (key: string) => boolean): void {
        for (const key of [...this.map.keys()]) if (test(key)) this.map.delete(key);
    }
}

/**
 * In-memory results shared by the side panel and the repository view, so switching filters,
 * tabs or conversations shows the last result instantly and only revalidates when it is stale.
 * Nothing here is persisted: closed-item lists can be large and go out of date quickly.
 */
export class RepoDataCache {
    private readonly searches = new Lru<SearchResult>(SEARCH_LIMIT);
    private readonly overviews = new Lru<RepoOverview>(OVERVIEW_LIMIT);

    getSearch(query: string): SearchResult | undefined {
        return this.searches.get(query);
    }

    setSearch(result: SearchResult): void {
        this.searches.set(result.query, result);
    }

    getOverview(key: string): RepoOverview | undefined {
        return this.overviews.get(key);
    }

    setOverview(key: string, overview: RepoOverview): void {
        this.overviews.set(key, overview);
    }

    /** Drops cached lists of a repository after a write (close, reopen, label…) changed them. */
    invalidateRepo(repo: string): void {
        const prefix = `repo:${repo.toLowerCase()} `;
        this.searches.deleteWhere((key) => key.toLowerCase().startsWith(prefix));
    }
}

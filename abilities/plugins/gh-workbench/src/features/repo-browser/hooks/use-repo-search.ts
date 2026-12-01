import { useCallback, useEffect, useRef, useState } from "react";
import type { GhClient } from "../../../domain/gh-client";
import { fetchSearchPage, repoSearchQuery, type RepoFilter } from "../../../domain/repo-search";
import type { RepoDataCache, SearchResult } from "../services/repo-data-cache";
import { useDebouncedValue } from "./use-debounced-value";

/** Cached results younger than this are shown without asking GitHub again. */
const FRESH_MS = 60_000;
const TYPING_DEBOUNCE_MS = 350;

export interface RepoSearchState {
    result: SearchResult | null;
    /** First load with nothing to show yet. */
    loading: boolean;
    /** Revalidating while cached results stay on screen. */
    refreshing: boolean;
    loadingMore: boolean;
    error: unknown;
    loadMoreError: unknown;
    loadMore: () => void;
    reload: () => void;
}

/**
 * Paged search over one repository. Results are shared through `cache`; typing is debounced;
 * stale responses are dropped; nothing is fetched while `active` is false. Only the default
 * "open" view polls, and only while a single page is loaded — closed and filtered lists are
 * fetched when asked for and never in the background.
 */
export function useRepoSearch(
    gh: GhClient,
    cache: RepoDataCache,
    repo: string | null,
    filter: RepoFilter,
    options: { active: boolean; pollMs?: number },
): RepoSearchState {
    const text = useDebouncedValue(filter.text, TYPING_DEBOUNCE_MS);
    const query = repo ? repoSearchQuery(repo, { ...filter, text }) : null;
    const [result, setResult] = useState<SearchResult | null>(() => (query ? (cache.getSearch(query) ?? null) : null));
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const [loadMoreError, setLoadMoreError] = useState<unknown>(null);
    const generation = useRef(0);
    const resultRef = useRef(result);
    resultRef.current = result;

    const fetchFirst = useCallback(
        (target: string, quiet: boolean) => {
            const current = ++generation.current;
            const shown = cache.getSearch(target);
            if (!quiet) {
                if (shown) setRefreshing(true);
                else setLoading(true);
            }
            setLoadingMore(false);
            setLoadMoreError(null);
            fetchSearchPage(gh, target)
                .then((page) => {
                    if (current !== generation.current) return;
                    const next: SearchResult = { query: target, ...page, fetchedAt: Date.now() };
                    cache.setSearch(next);
                    setResult(next);
                    setError(null);
                })
                .catch((reason: unknown) => {
                    if (current !== generation.current) return;
                    setError(reason);
                })
                .finally(() => {
                    if (current !== generation.current) return;
                    setLoading(false);
                    setRefreshing(false);
                });
        },
        [cache, gh],
    );

    // A new query shows whatever is cached for it at once, then revalidates if that is stale.
    useEffect(() => {
        if (!query) {
            setResult(null);
            return;
        }
        const cached = cache.getSearch(query) ?? null;
        setResult(cached);
        setError(null);
        setLoadMoreError(null);
        if (!options.active) return;
        if (!cached || Date.now() - cached.fetchedAt > FRESH_MS) fetchFirst(query, false);
        else {
            generation.current++;
            setLoading(false);
            setRefreshing(false);
        }
    }, [query, options.active, cache, fetchFirst]);

    const pollable = filter.state === "open" && Boolean(options.pollMs);
    useEffect(() => {
        if (!query || !options.active || !pollable || !options.pollMs) return;
        const timer = setInterval(() => {
            const shown = resultRef.current;
            // Re-fetching only page one would throw away pages the user scrolled to.
            if (shown && shown.endCursor && shown.items.length > 30) return;
            fetchFirst(query, true);
        }, options.pollMs);
        return () => clearInterval(timer);
    }, [query, options.active, options.pollMs, pollable, fetchFirst]);

    const loadMore = useCallback(() => {
        const shown = resultRef.current;
        if (!shown || !shown.hasNextPage || !shown.endCursor || loadingMore) return;
        const current = generation.current;
        setLoadingMore(true);
        setLoadMoreError(null);
        fetchSearchPage(gh, shown.query, shown.endCursor)
            .then((page) => {
                if (current !== generation.current) return;
                const seen = new Set(shown.items.map((item) => item.key));
                const next: SearchResult = {
                    ...shown,
                    items: [...shown.items, ...page.items.filter((item) => !seen.has(item.key))],
                    total: page.total,
                    endCursor: page.endCursor,
                    hasNextPage: page.hasNextPage,
                };
                cache.setSearch(next);
                setResult(next);
            })
            .catch((reason: unknown) => {
                if (current === generation.current) setLoadMoreError(reason);
            })
            .finally(() => {
                if (current === generation.current) setLoadingMore(false);
            });
    }, [cache, gh, loadingMore]);

    const reload = useCallback(() => {
        if (query) fetchFirst(query, false);
    }, [fetchFirst, query]);

    const visible = result && result.query === query ? result : null;
    return { result: visible, loading: loading || (Boolean(query) && !visible && !error && options.active), refreshing, loadingMore, error, loadMoreError, loadMore, reload };
}

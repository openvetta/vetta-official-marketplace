import { useCallback, useEffect, useRef, useState } from "react";
import type { GhClient } from "../../../domain/gh-client";
import { fetchBranchStatus, type BranchStatus } from "../../../domain/local-branch";
import { fetchRepoOverview, type RepoOverview } from "../../../domain/repo-items";
import type { RepoDataCache } from "../services/repo-data-cache";

const FRESH_MS = 60_000;

export interface RepoOverviewState {
    overview: RepoOverview | null;
    /** The local folder's branch; `null` without a folder or on a detached HEAD. */
    branch: BranchStatus | null;
    loading: boolean;
    error: unknown;
    reload: () => void;
}

/**
 * Repository facts (stats, labels, the branch's PR) plus, when `cwd` is a clone, its local
 * branch. Cached per repository so reopening the panel is instant; polls only while active.
 */
export function useRepoOverview(
    gh: GhClient,
    cache: RepoDataCache,
    repo: string | null,
    cwd: string | null,
    options: { active: boolean; pollMs?: number },
): RepoOverviewState {
    const key = repo ? repo.toLowerCase() : null;
    const [overview, setOverview] = useState<RepoOverview | null>(() => (key ? (cache.getOverview(key) ?? null) : null));
    const [branch, setBranch] = useState<BranchStatus | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const generation = useRef(0);

    const load = useCallback(() => {
        if (!repo || !key) return;
        const current = ++generation.current;
        setLoading(true);
        // The local branch decides which PR to look up, so git runs first (it is fast and offline).
        (cwd ? fetchBranchStatus(gh, cwd) : Promise.resolve(null))
            .then(async (head) => {
                if (current !== generation.current) return;
                setBranch(head);
                const next = await fetchRepoOverview(gh, repo, head?.name ?? null);
                if (current !== generation.current) return;
                cache.setOverview(key, next);
                setOverview(next);
                setError(null);
            })
            .catch((reason: unknown) => {
                if (current === generation.current) setError(reason);
            })
            .finally(() => {
                if (current === generation.current) setLoading(false);
            });
    }, [cache, cwd, gh, key, repo]);

    useEffect(() => {
        const cached = key ? (cache.getOverview(key) ?? null) : null;
        setOverview(cached);
        setError(null);
        if (!key || !options.active) return;
        // The branch can change between visits even when the GitHub side is fresh.
        if (!cached || Date.now() - cached.fetchedAt > FRESH_MS || cwd) load();
        if (!options.pollMs) return;
        const timer = setInterval(load, options.pollMs);
        return () => clearInterval(timer);
    }, [cache, cwd, key, load, options.active, options.pollMs]);

    const visible = overview && key && overview.repo.toLowerCase() === key ? overview : null;
    return { overview: visible, branch, loading, error, reload: load };
}

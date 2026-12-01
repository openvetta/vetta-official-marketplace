import { useCallback, useEffect, useRef, useState } from "react";
import type { GhClient } from "../../../domain/gh-client";
import { fetchBranchStatus, type BranchStatus } from "../../../domain/local-branch";
import { fetchRepoItems, type RepoItems } from "../../../domain/repo-items";

const POLL_MS = 60_000;

export interface RepoItemsState {
    data: RepoItems | null;
    branch: BranchStatus | null;
    loading: boolean;
    error: string | null;
    reload: () => void;
}

/**
 * Open items of the panel's repository plus the folder's current branch. Polls only while the
 * tab is the visible one, so warm (hidden) tabs cost nothing.
 */
export function useRepoItems(gh: GhClient, repo: string | null, cwd: string | null, active: boolean, onError: (error: unknown) => void): RepoItemsState {
    const [data, setData] = useState<RepoItems | null>(null);
    const [branch, setBranch] = useState<BranchStatus | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;
    const generation = useRef(0);

    const load = useCallback(() => {
        if (!repo || !cwd) return;
        const current = ++generation.current;
        setLoading(true);
        Promise.all([fetchRepoItems(gh, repo), fetchBranchStatus(gh, cwd)])
            .then(([items, head]) => {
                if (current !== generation.current) return;
                setData(items);
                setBranch(head);
                setError(null);
            })
            .catch((reason: unknown) => {
                if (current !== generation.current) return;
                setError(reason instanceof Error ? reason.message : String(reason));
                onErrorRef.current(reason);
            })
            .finally(() => {
                if (current === generation.current) setLoading(false);
            });
    }, [gh, repo, cwd]);

    useEffect(() => {
        setData((previous) => (previous?.repo === repo ? previous : null));
        if (!active) return;
        load();
        const timer = setInterval(load, POLL_MS);
        return () => clearInterval(timer);
    }, [active, load, repo]);

    return { data: data?.repo === repo ? data : null, branch, loading, error, reload: load };
}

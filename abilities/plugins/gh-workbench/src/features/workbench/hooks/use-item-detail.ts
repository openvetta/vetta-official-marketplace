import { useCallback, useEffect, useState } from "react";
import type { WorkItem } from "../../../domain/github-types";
import { fetchItemDetail, type ItemDetail } from "../../../domain/item-detail";
import type { WorkbenchStore } from "../../../domain/workbench-store";

export interface ItemDetailState {
    detail: ItemDetail | null;
    loading: boolean;
    error: string | null;
    reload: () => void;
}

/** Loads the full PR / issue for the detail pane; reloads when the item's update time moves. */
export function useItemDetail(store: WorkbenchStore, item: WorkItem | null, onError: (error: unknown) => void): ItemDetailState {
    const [detail, setDetail] = useState<ItemDetail | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [nonce, setNonce] = useState(0);
    const key = item ? `${item.key}@${item.updatedAt}` : null;

    useEffect(() => {
        if (!item) {
            setDetail(null);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        fetchItemDetail(store.gh, item.repo, item.number)
            .then((next) => {
                if (!cancelled) setDetail(next);
            })
            .catch((reason: unknown) => {
                if (cancelled) return;
                setError(reason instanceof Error ? reason.message : String(reason));
                onError(reason);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, nonce, store]);

    // Keep the previous item's detail out of view while the next one loads.
    const current = detail && item && detail.repo === item.repo && detail.number === item.number ? detail : null;
    const reload = useCallback(() => setNonce((value) => value + 1), []);
    return { detail: current, loading, error, reload };
}

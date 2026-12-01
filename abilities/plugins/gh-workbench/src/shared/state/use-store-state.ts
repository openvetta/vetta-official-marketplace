import { useSyncExternalStore } from "react";
import type { StoreState, WorkbenchStore } from "../../domain/workbench-store";

/** Re-renders whenever the store changes. */
export function useStoreState(store: WorkbenchStore): StoreState {
    return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

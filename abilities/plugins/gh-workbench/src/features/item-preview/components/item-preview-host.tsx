import type { ReactElement } from "react";
import { useStoreState } from "../../../shared/state/use-store-state";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { ItemPreviewDialog } from "./item-preview-dialog";

/** Global slot: the side panel cannot open window-level dialogs itself, so it asks this host. */
export function ItemPreviewHost({ deps }: { deps: WorkbenchDeps }): ReactElement | null {
    const state = useStoreState(deps.store);
    if (!state.preview) return null;
    // Key by item so switching items resets the dialog's loading state.
    return <ItemPreviewDialog key={state.preview.item.key} deps={deps} request={state.preview} viewer={state.snapshot?.viewer ?? null} />;
}

import { WORKSPACE_VIEW_ID } from "../../../constants";
import type { ConsoleDeck } from "../../../console-deck";
import type { OperationRecord } from "../../../domain/operation-gate";
import { describeOperation } from "./operation-wording";

/** Best effort: the SDK exposes the displayed session, but no window-focus flag. */
function appInForeground(): boolean {
  if (typeof document === "undefined") return true;
  if (document.visibilityState === "hidden") return false;
  return typeof document.hasFocus !== "function" || document.hasFocus();
}

/**
 * Tell the user about a waiting agent operation when they are not looking at its conversation.
 * Returns a close function for the reminder; the caller closes it when the operation settles.
 */
export function notifyPendingApproval(deck: ConsoleDeck, record: OperationRecord, sessionId: string): (() => void) | null {
  if (record.status !== "waiting") return null;
  try {
    const inView = deck.ctx.ui.isSessionInView?.(sessionId) ?? false;
    if (inView && appInForeground()) return null;
    const wording = describeOperation(record);
    const action = deck.t(wording.key, wording.params);
    const message = deck.t("approval.notifyWaiting", { actor: deck.t(`approval.actor.${record.actor.kind}`), action });
    const handle = deck.ctx.ui.notify({
      title: deck.t("card.approval"),
      message,
      variant: "warning",
      durationMs: 0,
      system: true,
      openView: { viewId: WORKSPACE_VIEW_ID, params: { tab: "agent", operation: record.id } }
    });
    return () => handle.close();
  } catch {
    return null;
  }
}

import type { CardDescriptor, PluginPendingToolCall } from "@vetta-org/plugin-sdk";
import { APPROVAL_CARD_TYPE } from "../../constants";

/** Fixed key so pending cards from concurrent calls in one message merge into one card. */
export const APPROVAL_PENDING_KEY = "docker-console:approval-pending";

/** The card shown while a change waits for the user, before the tool call has a result. */
export function pendingApprovalCard(toolCall: PluginPendingToolCall): CardDescriptor | null {
  if (toolCall.toolName !== "docker_operate") return null;
  // The host remembers this descriptor for the tool call's lifetime, so it must not depend on args
  // (streaming may still be incomplete) or on records created later by the handler.
  return { type: APPROVAL_CARD_TYPE, key: APPROVAL_PENDING_KEY, payload: { pending: true } };
}

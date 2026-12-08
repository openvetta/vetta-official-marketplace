import { useSyncExternalStore } from "react";
import type { SideChatState, SideChatStore } from "../services/side-chat-store";

export function useSideChatState(store: SideChatStore): SideChatState {
	return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

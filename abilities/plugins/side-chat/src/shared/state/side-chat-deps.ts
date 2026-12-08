import type { SideChatStore } from "../../features/side-chat/services/side-chat-store";

/** What the panel needs from the host, wired once in `index.tsx`. */
export interface SideChatDeps {
	store: SideChatStore;
	openExternal(url: string): void;
	/** Copies to the clipboard; reports failures itself and resolves false. */
	copy(text: string): Promise<boolean>;
}

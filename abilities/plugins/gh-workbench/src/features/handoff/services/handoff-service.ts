import type { WorkItem } from "../../../domain/github-types";
import { buildDigestSchedulePrompt, buildHandoffPrompt, type HandoffKind } from "../../../domain/handoff-prompts";
import type { ItemDetail } from "../../../domain/item-detail";
import { pathMatchesRepo } from "../../../domain/repo-locator";
import type { WorkbenchStore } from "../../../domain/workbench-store";

/** The conversation calls a hand-off needs (`ctx.conversation`). */
export interface ConversationDriver {
    createSession(cwd: string): Promise<unknown>;
    sendPrompt(text: string): Promise<{ status: string; error?: { message: string } }>;
}

export type HandoffResult = { status: "started"; cwd: string } | { status: "needs-folder" };

export interface HandoffService {
    /**
     * Starts a new session for the item inside a clone of its repository. Returns `needs-folder`
     * when no clone is known — the caller then guides the user to pick or create one.
     */
    start(kind: HandoffKind, item: WorkItem, detail: ItemDetail | null, folder?: string): Promise<HandoffResult>;
    /** Asks the AI to create the morning-digest scheduled task (not tied to one repository). */
    scheduleDigest(options: { hour: number; minute: number; weekdaysOnly: boolean }, folder?: string): Promise<HandoffResult>;
}

export function createHandoffService(store: WorkbenchStore, conversation: ConversationDriver, locale: () => string): HandoffService {
    async function send(cwd: string, prompt: string): Promise<void> {
        await conversation.createSession(cwd);
        const result = await conversation.sendPrompt(prompt);
        if (result.status === "failed") throw new Error(result.error?.message ?? "Could not send the prompt");
    }

    return {
        async start(kind, item, detail, folder) {
            let cwd: string | null;
            if (folder) {
                // Never trust a folder blindly: it must be a clone of this very repository.
                if (!(await pathMatchesRepo(store.gh, folder, item.repo))) return { status: "needs-folder" };
                await store.setRepoPath(item.repo, folder);
                cwd = folder;
            } else {
                cwd = await store.locateRepo(item.repo);
            }
            if (!cwd) return { status: "needs-folder" };
            await send(cwd, buildHandoffPrompt({ kind, item, detail, inClone: true, locale: locale() }));
            return { status: "started", cwd };
        },

        async scheduleDigest(options, folder) {
            const settings = store.getState().settings;
            const cwd = folder ?? settings.codeRoots[0] ?? null;
            if (!cwd) return { status: "needs-folder" };
            await send(cwd, buildDigestSchedulePrompt({ ...options, locale: locale() }));
            return { status: "started", cwd };
        },
    };
}

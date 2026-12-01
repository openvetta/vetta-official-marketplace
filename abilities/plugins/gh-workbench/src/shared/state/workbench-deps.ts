import type { PluginNotifyOptions, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import type { HandoffService } from "../../features/handoff/services/handoff-service";
import type { WorkbenchStore } from "../../domain/workbench-store";
import type { RepoProbeCache } from "../../features/current-repo/services/repo-probe-cache";

/** What the UI needs from the host, injected so components stay testable without `ctx`. */
export interface WorkbenchDeps {
    store: WorkbenchStore;
    handoff: HandoffService;
    notify: (options: PluginNotifyOptions) => void;
    openExternal: (url: string) => void;
    setHeader: (header: PluginWorkspaceViewHeader | null) => void;
    openWorkbench: () => void;
    /** Fills the current conversation's input without sending, so the user can edit first. */
    insertPrompt: (text: string) => void;
    /** Remembers which folders are GitHub clones (activity tab). */
    probes: RepoProbeCache;
}

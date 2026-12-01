import { GhError, type GhClient } from "./gh-client";
import { normalizeWorkItem, type WorkItem } from "./github-types";
import { attentionItems, fetchInbox, type AttentionItem, type InboxSnapshot } from "./inbox";
import { cloneTarget, normalizeRepo, pathMatchesRepo, scanCodeRoots } from "./repo-locator";
import { DEFAULT_SETTINGS, RECENT_REPO_LIMIT, parseSettings, type WorkbenchSettings } from "./workbench-settings";

/** The slice of `ctx.storage` the store uses. */
export interface TextStorage {
    readFile(path: string, encoding: "utf8"): Promise<string | null>;
    writeFile(path: string, data: string, encoding: "utf8"): Promise<unknown>;
}

export type ConnectionState =
    | { kind: "unknown" }
    | { kind: "ready" }
    | { kind: "not-installed" }
    | { kind: "command-disabled" }
    | { kind: "not-authenticated"; detail: string }
    | { kind: "error"; message: string };

export interface StoreState {
    loaded: boolean;
    settings: WorkbenchSettings;
    snapshot: InboxSnapshot | null;
    connection: ConnectionState;
    refreshing: boolean;
    scanning: boolean;
    /** Item another surface (activity tab) asked the page to open. */
    focusItem: WorkItem | null;
    /** Repository another surface asked the page's repository view to show. */
    focusRepo: string | null;
    /** Item shown in the global preview dialog (opened from the side panel). */
    preview: PreviewRequest | null;
}

export interface PreviewRequest {
    item: WorkItem;
    /** Whether the conversation that opened it runs inside a clone of the item's repository. */
    inClone: boolean;
}

export interface StoreEvents {
    /** New "needs me" items since the last refresh (never fired for the very first fetch). */
    onNewAttention?: (items: AttentionItem[]) => void;
    onAttentionCount?: (count: number) => void;
    onError?: (message: string, error: unknown) => void;
}

const SETTINGS_FILE = "settings.json";
const SNAPSHOT_FILE = "snapshot.json";
const SEEN_FILE = "seen.json";

/** Single source of truth for the page, the activity tab, the Agent tool and the background poller. */
export class WorkbenchStore {
    private state: StoreState = {
        loaded: false,
        settings: DEFAULT_SETTINGS,
        snapshot: null,
        connection: { kind: "unknown" },
        refreshing: false,
        scanning: false,
        focusItem: null,
        focusRepo: null,
        preview: null,
    };
    private readonly listeners = new Set<() => void>();
    private seen: Set<string> | null = null;
    private loading: Promise<void> | null = null;
    private inflight: Promise<InboxSnapshot | null> | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    private blockedReason: string | null = null;

    constructor(
        readonly gh: GhClient,
        private readonly storage: TextStorage,
        private readonly events: StoreEvents = {},
    ) {}

    getState = (): StoreState => this.state;

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    private set(patch: Partial<StoreState>): void {
        this.state = { ...this.state, ...patch };
        for (const listener of this.listeners) listener();
    }

    load(): Promise<void> {
        this.loading ??= (async () => {
            try {
                const [settingsText, snapshotText, seenText] = await Promise.all([
                    this.storage.readFile(SETTINGS_FILE, "utf8"),
                    this.storage.readFile(SNAPSHOT_FILE, "utf8"),
                    this.storage.readFile(SEEN_FILE, "utf8"),
                ]);
                const settings = parseSettings(settingsText ? JSON.parse(settingsText) : {});
                const snapshot = snapshotText ? normalizeSnapshot(JSON.parse(snapshotText) as InboxSnapshot) : null;
                this.seen = seenText ? new Set(JSON.parse(seenText) as string[]) : null;
                this.set({ loaded: true, settings, snapshot });
                if (snapshot) this.events.onAttentionCount?.(attentionItems(snapshot).length);
            } catch (error) {
                // Unreadable or corrupt cache: start from defaults instead of leaving the page dead.
                this.set({ loaded: true });
                this.events.onError?.("Could not read saved workbench data", error);
            }
        })();
        return this.loading;
    }

    /** Fetches the inbox. Concurrent callers share one request. */
    refresh(): Promise<InboxSnapshot | null> {
        this.inflight ??= this.doRefresh().finally(() => {
            this.inflight = null;
        });
        return this.inflight;
    }

    private async doRefresh(): Promise<InboxSnapshot | null> {
        await this.load();
        if (this.blockedReason) {
            this.set({ connection: { kind: "error", message: this.blockedReason } });
            return null;
        }
        this.set({ refreshing: true });
        try {
            const snapshot = await fetchInbox(this.gh, this.state.settings.scopes);
            this.set({ snapshot, connection: { kind: "ready" }, refreshing: false });
            await this.persist(SNAPSHOT_FILE, JSON.stringify(snapshot));
            await this.trackAttention(snapshot);
            return snapshot;
        } catch (error) {
            this.set({ refreshing: false, connection: connectionFromError(error) });
            if (!(error instanceof GhError) || error.code === "failed") {
                this.events.onError?.(error instanceof Error ? error.message : String(error), error);
            }
            return null;
        }
    }

    private async trackAttention(snapshot: InboxSnapshot): Promise<void> {
        const attention = attentionItems(snapshot);
        this.events.onAttentionCount?.(attention.length);
        const keys = attention.map((entry) => entry.item.key);
        if (this.seen) {
            const fresh = attention.filter((entry) => !this.seen?.has(entry.item.key));
            if (fresh.length && this.state.settings.notifyNew) this.events.onNewAttention?.(fresh);
        }
        // Keep keys that dropped out for a while, so an item bouncing in and out does not re-notify.
        const merged = [...new Set([...keys, ...(this.seen ?? [])])].slice(0, 500);
        this.seen = new Set(merged);
        await this.persist(SEEN_FILE, JSON.stringify(merged));
    }

    /** Cache writes are best effort; settings writes go through `updateSettings` and do throw. */
    private async persist(path: string, data: string): Promise<void> {
        try {
            await this.storage.writeFile(path, data, "utf8");
        } catch (error) {
            this.events.onError?.(`Could not save ${path}`, error);
        }
    }

    /** Puts the page into an explained error state without calling GitHub (e.g. a permission is missing). */
    block(message: string): void {
        this.blockedReason = message;
        this.set({ connection: { kind: "error", message } });
    }

    async updateSettings(patch: Partial<WorkbenchSettings>): Promise<void> {
        await this.load();
        const before = this.state.settings;
        const settings = parseSettings({ ...before, ...patch });
        this.set({ settings });
        await this.storage.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2), "utf8");
        if (patch.pollMinutes !== undefined && patch.pollMinutes !== before.pollMinutes) this.startPolling();
        if (patch.scopes && patch.scopes.join() !== before.scopes.join()) void this.refresh();
    }

    async setRepoPath(repo: string, path: string | null): Promise<void> {
        await this.load();
        const repoPaths = { ...this.state.settings.repoPaths };
        if (path) repoPaths[normalizeRepo(repo)] = path;
        else delete repoPaths[normalizeRepo(repo)];
        await this.updateSettings({ repoPaths });
    }

    /**
     * Finds a local clone of `repo`: the remembered folder if it still is one, otherwise a scan
     * of the code folders. Never returns a folder belonging to another repository.
     */
    async locateRepo(repo: string): Promise<string | null> {
        await this.load();
        const remembered = this.repoPath(repo);
        if (remembered && (await pathMatchesRepo(this.gh, remembered, repo))) return remembered;
        if (remembered) await this.setRepoPath(repo, null);
        if (this.state.settings.codeRoots.length) {
            await this.scanCodeRoots();
            const scanned = this.repoPath(repo);
            if (scanned && (await pathMatchesRepo(this.gh, scanned, repo))) return scanned;
        }
        return null;
    }

    /** Clones `repo` into `parent/<name>` (or reuses it when that folder already is the clone). */
    async cloneRepo(repo: string, parent: string): Promise<string> {
        const target = cloneTarget(parent, repo);
        if (!(await pathMatchesRepo(this.gh, target, repo))) {
            if (await this.gh.directoryExists(target)) throw new Error(`${target} already exists and is not a clone of ${repo}`);
            await this.gh.cloneRepo(repo, target);
        }
        await this.setRepoPath(repo, target);
        return target;
    }

    repoPath(repo: string): string | null {
        return this.state.settings.repoPaths[normalizeRepo(repo)] ?? null;
    }

    /** Scans the configured code roots and merges what it finds; returns how many repos were mapped. */
    async scanCodeRoots(): Promise<number> {
        await this.load();
        this.set({ scanning: true });
        try {
            const found = await scanCodeRoots(this.gh, this.state.settings.codeRoots);
            // Paths the user picked by hand win over scan results.
            await this.updateSettings({ repoPaths: { ...found, ...this.state.settings.repoPaths } });
            return Object.keys(found).length;
        } finally {
            this.set({ scanning: false });
        }
    }

    /** Moves `repo` to the front of the repository view's recent list. */
    async rememberRepo(repo: string): Promise<void> {
        await this.load();
        const key = normalizeRepo(repo);
        const recent = this.state.settings.recentRepos;
        if (recent[0] && normalizeRepo(recent[0]) === key) return;
        const next = [repo, ...recent.filter((entry) => normalizeRepo(entry) !== key)].slice(0, RECENT_REPO_LIMIT);
        try {
            await this.updateSettings({ recentRepos: next });
        } catch (error) {
            this.events.onError?.("Could not save recent repositories", error);
        }
    }

    /** Opens (or closes, with `null`) the global preview dialog. */
    openPreview(request: PreviewRequest | null): void {
        this.set({ preview: request });
    }

    /** Asks the workbench page to show a repository in its repository view (`null` clears it). */
    openRepo(repo: string | null): void {
        this.set({ focusRepo: repo });
    }

    /** Asks the workbench page to select an item. */
    focus(item: WorkItem | null): void {
        this.set({ focusItem: item });
    }

    startPolling(): void {
        this.stopPolling();
        const minutes = this.state.settings.pollMinutes;
        if (minutes <= 0) return;
        this.timer = setInterval(() => {
            if (this.state.connection.kind === "ready") void this.refresh();
        }, minutes * 60_000);
    }

    stopPolling(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }
}

/** Snapshots cached by an older version lack newer item fields. */
function normalizeSnapshot(snapshot: InboxSnapshot): InboxSnapshot {
    const fix = (list: WorkItem[] | undefined) => (list ?? []).map(normalizeWorkItem);
    return {
        ...snapshot,
        review: fix(snapshot.review),
        mine: fix(snapshot.mine),
        mentions: fix(snapshot.mentions),
        assigned: fix(snapshot.assigned),
        board: fix(snapshot.board),
    };
}

export function connectionFromError(error: unknown): ConnectionState {
    if (error instanceof GhError) {
        if (error.code === "not-installed") return { kind: "not-installed" };
        if (error.code === "command-disabled") return { kind: "command-disabled" };
        if (error.code === "not-authenticated") return { kind: "not-authenticated", detail: error.stderr };
        return { kind: "error", message: error.message };
    }
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
}

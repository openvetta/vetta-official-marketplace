import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, cn } from "@vetta-org/ui";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import { allItems, attentionItems, communityBuckets } from "../../../domain/inbox";
import { RepoView } from "../../repo-browser/components/repo-view";
import { FolderDialog } from "../../handoff/components/folder-dialog";
import { RepoLocationDialog } from "../../handoff/components/repo-location-dialog";
import { useHandoff } from "../../handoff/hooks/use-handoff";
import { FailureMessage } from "../../../shared/components/failure-message";
import { InlineNotice } from "../../../shared/components/inline-notice";
import { ItemListSkeleton } from "../../../shared/components/item-list-skeleton";
import { Octicon } from "../../../shared/components/octicon";
import { TabBar, type TabItem } from "../../../shared/components/tab-bar";
import { relativeTime } from "../../../shared/formatters/relative-time";
import { useStoreState } from "../../../shared/state/use-store-state";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { BoardPanel } from "./board-panel";
import { CommunityPanel } from "./community-panel";
import { ConnectPanel } from "./connect-panel";
import { DetailPane } from "./detail-pane";
import { InboxPanel } from "./inbox-panel";
import { SettingsDialog } from "./settings-dialog";

type TabId = "inbox" | "board" | "repo" | "community";

/** Cached data younger than this is shown without an automatic refresh on open. */
const FRESH_ON_OPEN_MS = 60_000;

/** The GitHub Workbench page: needs-me inbox, repository board and community queue, with a detail pane. */
export function WorkbenchView({ deps }: { deps: WorkbenchDeps }): ReactElement {
    const { t, locale } = useTranslation();
    const { store } = deps;
    const state = useStoreState(store);
    const handoff = useHandoff(deps);
    const [tab, setTab] = useState<TabId>("inbox");
    const [selected, setSelected] = useState<WorkItem | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [browseRepo, setBrowseRepo] = useState<string | null>(null);
    const [, setTick] = useState(0);

    useEffect(() => {
        void store.load().then(() => {
            const snapshot = store.getState().snapshot;
            if (!snapshot || Date.now() - snapshot.fetchedAt > FRESH_ON_OPEN_MS) void store.refresh();
        });
        // Keep "updated 3 min ago" honest while the page stays open.
        const timer = setInterval(() => setTick((value) => value + 1), 30_000);
        return () => clearInterval(timer);
    }, [store]);

    // The activity tab (or the Agent) can ask the page to open a specific item.
    useEffect(() => {
        if (!state.focusItem) return;
        setSelected(state.focusItem);
        store.focus(null);
    }, [state.focusItem, store]);

    // The side panel can ask for a repository ("browse in workbench").
    useEffect(() => {
        if (!state.focusRepo) return;
        setBrowseRepo(state.focusRepo);
        setTab("repo");
        setSelected(null);
        store.openRepo(null);
    }, [state.focusRepo, store]);

    const snapshot = state.snapshot;
    const { recentRepos, scopes } = state.settings;
    const shownRepo = browseRepo ?? recentRepos[0] ?? scopes.find((scope) => scope.includes("/")) ?? null;
    const repoSuggestions = useMemo(() => {
        const seen = new Map<string, string>();
        const add = (repo: string) => {
            if (!seen.has(repo.toLowerCase())) seen.set(repo.toLowerCase(), repo);
        };
        recentRepos.forEach(add);
        scopes.filter((scope) => scope.includes("/")).forEach(add);
        if (snapshot) for (const item of allItems(snapshot).values()) add(item.repo);
        return [...seen.values()];
    }, [recentRepos, scopes, snapshot]);
    const attention = useMemo(() => (snapshot ? attentionItems(snapshot) : []), [snapshot]);
    const community = useMemo(() => (snapshot ? communityBuckets(snapshot, state.settings.staleDays) : { contributions: [], stale: [] }), [snapshot, state.settings.staleDays]);

    // Follow refreshed data for the open item (CI or review state may have changed).
    useEffect(() => {
        if (!snapshot || !selected) return;
        const fresh = allItems(snapshot).get(selected.key);
        if (fresh && fresh.updatedAt !== selected.updatedAt) setSelected(fresh);
    }, [snapshot, selected]);

    useEffect(() => {
        deps.setHeader({
            right: (
                <div className="no-drag flex items-center gap-1">
                    {snapshot ? (
                        <span className="mr-1 text-[11px] text-muted-foreground">
                            {t("view.updated", { time: relativeTime(snapshot.fetchedAt, locale) })}
                        </span>
                    ) : null}
                    <Button variant="ghost" size="icon-sm" aria-label={t("view.refresh")} onClick={() => void store.refresh()} disabled={state.refreshing}>
                        <Octicon name="sync" className={state.refreshing ? "animate-spin" : undefined} />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("settings.title")} onClick={() => setSettingsOpen(true)}>
                        <Octicon name="gear" />
                    </Button>
                </div>
            ),
        });
    });
    useEffect(() => () => deps.setHeader(null), [deps]);

    const needsConnect = state.connection.kind === "not-installed" || state.connection.kind === "not-authenticated" || state.connection.kind === "command-disabled";
    const tabs: TabItem<TabId>[] = [
        { id: "inbox", label: t("tab.inbox"), count: attention.length },
        { id: "board", label: t("tab.board"), count: snapshot?.board.length },
        { id: "repo", label: t("tab.repo") },
        { id: "community", label: t("tab.community"), count: community.contributions.length },
    ];
    const selectedKey = selected?.key ?? null;

    let body: ReactElement;
    if (needsConnect) {
        body = <ConnectPanel connection={state.connection} checking={state.refreshing} onRetry={() => void store.refresh()} />;
    } else if (!snapshot) {
        body =
            state.connection.kind === "error" ? (
                <div className="flex flex-1 items-center justify-center">
                    <FailureMessage error={new Error(state.connection.message)} onRetry={() => void store.refresh()} retrying={state.refreshing} />
                </div>
            ) : (
                <div className="mx-auto w-full max-w-3xl px-6 pt-8">
                    <div className="mb-5 flex flex-col gap-2" aria-hidden>
                        <div className="h-5 w-40 animate-pulse rounded-full bg-muted" />
                        <div className="h-3 w-56 animate-pulse rounded-full bg-muted/70" />
                    </div>
                    <ItemListSkeleton rows={7} />
                </div>
            );
    } else {
        body = (
            <div className="flex min-h-0 flex-1">
                <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", selected ? "max-w-xl" : "mx-auto max-w-3xl")}>
                    <div className="flex items-center gap-3 px-6 pt-5 pb-2">
                        <div className="min-w-0 flex-1">
                            <h1 className="m-0 text-lg font-semibold">{t("view.title")}</h1>
                            <p className="m-0 mt-0.5 text-xs text-muted-foreground">{t("view.subtitle", { login: snapshot.viewer })}</p>
                        </div>
                    </div>
                    <div className="px-6 pb-1">
                        <TabBar tabs={tabs} active={tab} onChange={setTab} label={t("view.title")} />
                    </div>
                    {state.connection.kind === "error" ? (
                        <InlineNotice
                            className="mx-6 mt-1"
                            error={new Error(state.connection.message)}
                            message={t("view.refreshFailedShort")}
                            onRetry={() => void store.refresh()}
                            retrying={state.refreshing}
                        />
                    ) : null}
                    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8">
                        {tab === "inbox" ? (
                            <InboxPanel attention={attention} selectedKey={selectedKey} onSelect={setSelected} />
                        ) : tab === "board" ? (
                            <BoardPanel
                                items={snapshot.board}
                                total={snapshot.boardTotal}
                                hasScopes={state.settings.scopes.length > 0}
                                selectedKey={selectedKey}
                                onSelect={setSelected}
                            />
                        ) : tab === "repo" ? (
                            <RepoView
                                deps={deps}
                                repo={shownRepo}
                                suggestions={repoSuggestions}
                                selectedKey={selectedKey}
                                onPickRepo={(repo) => {
                                    setBrowseRepo(repo);
                                    setSelected(null);
                                }}
                                onSelect={setSelected}
                            />
                        ) : (
                            <CommunityPanel buckets={community} staleDays={state.settings.staleDays} selectedKey={selectedKey} onSelect={setSelected} />
                        )}
                    </div>
                </div>
                {selected ? (
                    <div className="min-h-0 min-w-0 flex-1 bg-muted/30">
                        <DetailPane deps={deps} item={selected} viewer={snapshot.viewer} handoff={handoff} onClose={() => setSelected(null)} />
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="relative flex h-full min-h-0 flex-col bg-background text-foreground">
            {body}
            {settingsOpen ? <SettingsDialog deps={deps} handoff={handoff} onClose={() => setSettingsOpen(false)} /> : null}
            {handoff.pending?.kind === "repo" ? (
                <RepoLocationDialog
                    repo={handoff.pending.repo}
                    action={handoff.pending.action}
                    cloneParents={handoff.pending.cloneParents}
                    store={store}
                    onClose={handoff.cancel}
                    onReady={handoff.pending.resume}
                />
            ) : handoff.pending?.kind === "any" ? (
                <FolderDialog
                    repo={null}
                    gh={store.gh}
                    suggestions={handoff.pending.suggestions}
                    onClose={handoff.cancel}
                    onPick={handoff.pending.resume}
                />
            ) : null}
        </div>
    );
}

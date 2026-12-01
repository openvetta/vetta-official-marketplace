import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import { describeFailure } from "../../../domain/failure";
import { EmptyState } from "../../../shared/components/empty-state";
import { FailureMessage } from "../../../shared/components/failure-message";
import { InlineNotice } from "../../../shared/components/inline-notice";
import { Octicon } from "../../../shared/components/octicon";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { useRepoOverview } from "../hooks/use-repo-overview";
import { RepoBrowser } from "./repo-browser";
import { RepoPicker } from "./repo-picker";
import { RepoPickerBody } from "./repo-picker-body";
import { RepoSummary } from "./repo-summary";

/** Workbench tab: browse any repository's issues and PRs, not only what involves you. */
export function RepoView({
    deps,
    repo,
    suggestions,
    selectedKey,
    onPickRepo,
    onSelect,
}: {
    deps: WorkbenchDeps;
    repo: string | null;
    suggestions: readonly string[];
    selectedKey: string | null;
    onPickRepo: (repo: string) => void;
    onSelect: (item: WorkItem) => void;
}): ReactElement {
    const { t } = useTranslation();
    const { overview, loading, error, reload } = useRepoOverview(deps.store.gh, deps.repoCache, repo, null, { active: repo !== null });
    const [refreshKey, setRefreshKey] = useState(0);

    // Only repositories that actually loaded go into the recent list.
    useEffect(() => {
        if (overview) void deps.store.rememberRepo(overview.repo);
    }, [deps.store, overview]);

    if (!repo) {
        return (
            <EmptyState icon="telescope" tone="info" title={t("repoView.pick.title")}>
                <p className="m-0 mb-4">{t("repoView.pick.body")}</p>
                <div className="mx-auto w-full max-w-sm rounded-2xl bg-muted/50 p-3 text-left">
                    <RepoPickerBody suggestions={suggestions} onPick={onPickRepo} />
                </div>
            </EmptyState>
        );
    }

    const switcher = (
        <RepoPicker
            suggestions={suggestions.filter((entry) => entry.toLowerCase() !== repo.toLowerCase())}
            onPick={onPickRepo}
            trigger={
                <Button variant="ghost" size="sm" className="gap-1.5 rounded-full">
                    <Octicon name="arrow-right" className="size-3.5" />
                    {t("repoView.switch")}
                </Button>
            }
        />
    );

    return (
        <div className="flex flex-col gap-3 px-2 pt-1">
            <div className="flex items-start gap-2">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <Octicon name="repo" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => deps.openExternal(overview?.stats?.url ?? `https://github.com/${repo}`)}
                            className="truncate text-left text-sm font-semibold hover:underline"
                        >
                            {repo}
                        </button>
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t("view.refresh")}
                            onClick={() => {
                                reload();
                                setRefreshKey((value) => value + 1);
                            }}
                            disabled={loading}
                        >
                            <Octicon name="sync" className={loading ? "animate-spin" : undefined} />
                        </Button>
                        <div className="ml-auto">{switcher}</div>
                    </div>
                    {overview?.stats ? <RepoSummary stats={overview.stats} onOpen={deps.openExternal} /> : !error ? <div className="h-3 w-2/3 animate-pulse rounded-full bg-muted" /> : null}
                </div>
            </div>
            {!overview && error ? (
                <FailureMessage
                    error={error}
                    onRetry={reload}
                    retrying={loading}
                    extraActions={describeFailure(error).kind === "not-found" ? switcher : undefined}
                />
            ) : (
                <>
                    {overview && error ? <InlineNotice error={error} message={t("list.staleResults")} onRetry={reload} retrying={loading} /> : null}
                    <RepoBrowser
                        key={repo.toLowerCase()}
                        deps={deps}
                        repo={repo}
                        stats={overview?.stats ?? null}
                        labels={overview?.labels ?? []}
                        active
                        refreshKey={refreshKey}
                        selectedKey={selectedKey}
                        onSelect={onSelect}
                    />
                </>
            )}
        </div>
    );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, INPUT_FILL_CLASS, Input, Spin, cn } from "@vetta-org/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { Label, WorkItem } from "../../../domain/github-types";
import type { RepoStats } from "../../../domain/repo-items";
import { DEFAULT_REPO_FILTER, activeFilterCount, stateCounts, type RepoFilter, type StateFilter } from "../../../domain/repo-search";
import { Octicon } from "../../../shared/components/octicon";
import { SegmentedControl } from "../../../shared/components/segmented-control";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { useRepoSearch } from "../hooks/use-repo-search";
import { RepoFilterFields } from "./repo-filter-fields";
import { RepoFilterPopover } from "./repo-filter-popover";
import { RepoItemList } from "./repo-item-list";

/**
 * Every issue and pull request of one repository — open, closed or all — with search, filters
 * and paging. Layouts: `compact` for the side panel (advanced filters in a popover), `stacked`
 * for the workbench column, `wide` for a full page (state switch and search share one row).
 */
export function RepoBrowser({
    deps,
    repo,
    stats,
    labels,
    active,
    layout = "stacked",
    pollMs,
    selectedKey,
    refreshKey = 0,
    onSelect,
}: {
    deps: WorkbenchDeps;
    repo: string;
    stats: RepoStats | null;
    labels: readonly Label[];
    active: boolean;
    layout?: "compact" | "stacked" | "wide";
    pollMs?: number;
    selectedKey: string | null;
    /** Bump to re-fetch the list (e.g. the parent's refresh button). */
    refreshKey?: number;
    onSelect: (item: WorkItem) => void;
}): ReactElement {
    const { t, locale } = useTranslation();
    const compact = layout === "compact";
    const wide = layout === "wide";
    const [filter, setFilter] = useState<RepoFilter>(DEFAULT_REPO_FILTER);
    const search = useRepoSearch(deps.store.gh, deps.repoCache, repo, filter, { active, pollMs });
    const change = useCallback((patch: Partial<RepoFilter>) => setFilter((current) => ({ ...current, ...patch })), []);
    const reloadRef = useRef(search.reload);
    reloadRef.current = search.reload;
    useEffect(() => {
        if (refreshKey > 0) reloadRef.current();
    }, [refreshKey]);
    const reset = useCallback(() => setFilter((current) => ({ ...DEFAULT_REPO_FILTER, state: current.state })), []);

    const extra = activeFilterCount(filter);
    const narrowed = extra > 0 || filter.text.trim() !== "";
    // Repository-wide totals are exact only without extra filters; with them, show the result count.
    const counts = useMemo(() => (stats && !narrowed ? stateCounts(stats, filter.kind) : null), [stats, narrowed, filter.kind]);
    const format = (value: number | undefined) => (value === undefined ? undefined : value.toLocaleString(locale));
    const states: StateFilter[] = ["open", "closed", "all"];

    const busy = search.refreshing || (search.loading && search.result) ? <Spin size="sm" className="text-muted-foreground" label={t("common.loading")} /> : null;
    const stateSwitch = (
        <div className="flex items-center gap-2">
            <SegmentedControl
                label={t("filter.state")}
                value={filter.state}
                onChange={(state) => change({ state })}
                options={states.map((state) => ({
                    value: state,
                    label: t(`filter.state.${state}`),
                    hint: counts ? format(counts[state]) : state === filter.state && search.result ? format(search.result.total) : undefined,
                }))}
            />
            {/* Beside the search box it would resize the box on every keystroke; `wide` shows it with the filters. */}
            {wide ? null : busy}
        </div>
    );

    return (
        <div className={cn("flex flex-col", wide ? "gap-3" : "gap-2")}>
            <div className={wide ? "flex flex-wrap items-center gap-3" : "flex items-center gap-1.5"}>
                {wide ? stateSwitch : null}
                <div className={cn("relative flex-1", wide ? "min-w-48" : "min-w-0")}>
                    <Octicon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        aria-label={t("filter.search")}
                        placeholder={t(layout === "stacked" ? "filter.search" : "filter.search.short")}
                        value={filter.text}
                        onChange={(event) => change({ text: event.target.value })}
                        className={cn(INPUT_FILL_CLASS, wide ? "h-8" : "h-7", "pl-8 text-xs")}
                    />
                    {filter.text ? (
                        <button
                            type="button"
                            aria-label={t("filter.clearSearch")}
                            onClick={() => change({ text: "" })}
                            className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                            <Octicon name="x" className="size-3" />
                        </button>
                    ) : null}
                </div>
                {compact ? <RepoFilterPopover filter={filter} labels={labels} onChange={change} onReset={reset} /> : null}
            </div>
            {compact ? null : (
                <div className="flex flex-wrap items-center gap-2">
                    <RepoFilterFields filter={filter} labels={labels} onChange={change} layout="inline" />
                    {extra ? (
                        <Button variant="ghost" size="xs" onClick={reset}>
                            <Octicon name="x" className="size-3" />
                            {t("filter.reset")}
                        </Button>
                    ) : null}
                    {wide ? busy : null}
                </div>
            )}
            {wide ? null : stateSwitch}
            <RepoItemList
                search={search}
                state={filter.state}
                filtered={narrowed}
                selectedKey={selectedKey}
                compact={compact}
                onSelect={onSelect}
                onResetFilters={() => setFilter((current) => ({ ...DEFAULT_REPO_FILTER, state: current.state }))}
            />
        </div>
    );
}

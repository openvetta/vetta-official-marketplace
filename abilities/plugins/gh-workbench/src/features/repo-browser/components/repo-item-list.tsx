import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import { SEARCH_RESULT_CAP, type StateFilter } from "../../../domain/repo-search";
import { EmptyState } from "../../../shared/components/empty-state";
import { FailureMessage } from "../../../shared/components/failure-message";
import { InlineNotice } from "../../../shared/components/inline-notice";
import { ItemListSkeleton } from "../../../shared/components/item-list-skeleton";
import { Octicon } from "../../../shared/components/octicon";
import { ItemRow } from "../../workbench/components/item-row";
import type { RepoSearchState } from "../hooks/use-repo-search";

/** Results of a repository search with every state handled: loading, failed, empty, partial and paged. */
export function RepoItemList({
    search,
    state,
    filtered,
    selectedKey,
    compact = false,
    onSelect,
    onResetFilters,
}: {
    search: RepoSearchState;
    state: StateFilter;
    /** Whether anything beyond the state is narrowing the results (labels, text…). */
    filtered: boolean;
    selectedKey: string | null;
    compact?: boolean;
    onSelect: (item: WorkItem) => void;
    onResetFilters: () => void;
}): ReactElement {
    const { t, locale } = useTranslation();
    const { result } = search;

    if (!result) {
        if (search.error) return <FailureMessage error={search.error} onRetry={search.reload} retrying={search.loading} compact={compact} />;
        return <ItemListSkeleton rows={compact ? 4 : 6} />;
    }

    if (!result.items.length) {
        if (filtered) {
            return (
                <EmptyState
                    compact={compact}
                    icon="search"
                    title={t("list.empty.filtered.title")}
                    actions={
                        <Button size="sm" variant="secondary" onClick={onResetFilters}>
                            {t("filter.reset")}
                        </Button>
                    }
                >
                    {t("list.empty.filtered.body")}
                </EmptyState>
            );
        }
        return (
            <EmptyState compact={compact} tone={state === "open" ? "success" : "neutral"} icon={state === "open" ? "check-circle" : "history"} title={t(`list.empty.${state}.title`)}>
                {t(`list.empty.${state}.body`)}
            </EmptyState>
        );
    }

    const capped = !result.hasNextPage && result.total > result.items.length && result.items.length >= SEARCH_RESULT_CAP;
    return (
        <div className="flex flex-col">
            {search.error ? <InlineNotice className="mx-1 mb-1.5" error={search.error} message={t("list.staleResults")} onRetry={search.reload} retrying={search.refreshing} /> : null}
            <div className="flex flex-col gap-0.5" aria-busy={search.refreshing}>
                {result.items.map((item) => (
                    <ItemRow key={item.key} item={item} selected={item.key === selectedKey} showCommunity hideRepo onSelect={onSelect} />
                ))}
            </div>
            <div className="flex flex-col items-center gap-2 px-2 pt-3 pb-2">
                {result.hasNextPage ? (
                    search.loadMoreError ? (
                        <InlineNotice className="w-full" error={search.loadMoreError} message={t("list.loadMoreFailed")} onRetry={search.loadMore} retrying={search.loadingMore} />
                    ) : (
                        <Button size="sm" variant="secondary" className="w-full max-w-xs rounded-full" onClick={search.loadMore} disabled={search.loadingMore}>
                            {search.loadingMore ? <Spin size="sm" /> : <Octicon name="chevron-down" />}
                            {search.loadingMore ? t("list.loadingMore") : t("list.loadMore")}
                        </Button>
                    )
                ) : null}
                <span className="text-[11px] text-muted-foreground tabular-nums">
                    {result.hasNextPage
                        ? t("list.shownOf", { shown: result.items.length.toLocaleString(locale), total: result.total.toLocaleString(locale) })
                        : capped
                          ? t("list.capped", { cap: SEARCH_RESULT_CAP.toLocaleString(locale) })
                          : t("list.allShown", { count: result.items.length.toLocaleString(locale) })}
                </span>
            </div>
        </div>
    );
}

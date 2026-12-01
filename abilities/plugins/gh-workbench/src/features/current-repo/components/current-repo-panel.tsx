import { useActivityTab, useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { branchPullRequest } from "../../../domain/repo-items";
import { EmptyState } from "../../../shared/components/empty-state";
import { Octicon } from "../../../shared/components/octicon";
import { SectionHeading } from "../../../shared/components/section-heading";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { ItemRow } from "../../workbench/components/item-row";
import { useRepoItems } from "../hooks/use-repo-items";
import { useRepoProbe } from "../hooks/use-repo-probe";
import { BranchCard } from "./branch-card";
import { RepoStatsCard } from "./repo-stats-card";

const LIST_LIMIT = 20;

/** Activity-panel tab: the GitHub side of the folder this conversation works in. */
export function CurrentRepoPanel({ deps }: { deps: WorkbenchDeps }): ReactElement {
    const { t } = useTranslation();
    const { cwd, active } = useActivityTab();
    const probe = useRepoProbe(deps.probes, cwd);
    const repo = typeof probe === "string" ? probe : null;
    const { data, branch, loading, error, reload } = useRepoItems(deps.store.gh, repo, cwd, active, (reason) =>
        deps.notify({ message: t("repo.loadFailed"), error: reason }),
    );

    if (probe === undefined) {
        return (
            <div className="flex justify-center py-10">
                <Spin className="text-muted-foreground" label={t("common.loading")} />
            </div>
        );
    }
    if (!repo) {
        return (
            <EmptyState icon="repo" title={t("repo.notRepo.title")}>
                {t("repo.notRepo.body")}
            </EmptyState>
        );
    }

    const pr = data ? branchPullRequest(data.items, branch?.name ?? null) : null;
    const others = (data?.items ?? []).filter((item) => item.key !== pr?.key).slice(0, LIST_LIMIT);

    return (
        <div className="flex h-full min-h-0 flex-col">
            <header className="flex items-center gap-1 px-3 pt-3 pb-2">
                <Octicon name="repo" className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{repo}</span>
                <Button variant="ghost" size="icon-xs" aria-label={t("view.refresh")} onClick={reload} disabled={loading}>
                    <Octicon name="sync" className={loading ? "animate-spin" : undefined} />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={t("repo.openWorkbench")} onClick={deps.openWorkbench}>
                    <Octicon name="inbox" />
                </Button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
                {error && !data ? (
                    <p role="alert" className="m-0 px-1 text-xs text-destructive">
                        {error}
                    </p>
                ) : !data ? (
                    <div className="flex justify-center py-10">
                        <Spin className="text-muted-foreground" label={t("common.loading")} />
                    </div>
                ) : (
                    <>
                        <div className="flex flex-col gap-2">
                            {data.stats ? <RepoStatsCard stats={data.stats} onOpen={deps.openExternal} /> : null}
                            {branch ? <BranchCard deps={deps} repo={repo} status={branch} defaultBranch={data.stats?.defaultBranch ?? null} pr={pr} /> : null}
                        </div>
                        <SectionHeading title={t("repo.open")} count={data.total} />
                        {others.length ? (
                            <div className="flex flex-col gap-0.5">
                                {others.map((item) => (
                                    <ItemRow
                                        key={item.key}
                                        item={item}
                                        selected={false}
                                        showCommunity
                                        onSelect={(picked) => deps.store.openPreview({ item: picked, inClone: true })}
                                    />
                                ))}
                            </div>
                        ) : (
                            <p className="m-0 px-2 text-xs text-muted-foreground">{t("repo.nothingOpen")}</p>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

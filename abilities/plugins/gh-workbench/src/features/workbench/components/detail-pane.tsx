import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@vetta-org/ui";
import { Fragment, useState, type ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import { handoffKinds } from "../../../domain/handoff-prompts";
import { canMerge, canWrite } from "../../../domain/item-detail";
import { runWriteAction, type WriteAction } from "../../../domain/write-actions";
import type { HandoffController } from "../../handoff/hooks/use-handoff";
import { ItemKindIcon } from "../../../shared/components/item-kind-icon";
import { Octicon } from "../../../shared/components/octicon";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { useItemDetail } from "../hooks/use-item-detail";
import { ItemDetailBody } from "./item-detail-body";
import { ItemMeta } from "./item-heading";
import { WriteActionDialog, type WriteActionType } from "./write-action-dialog";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

/** Everything about the selected item, plus hand-off buttons and confirmed write actions. */
export function DetailPane({
    deps,
    item,
    viewer,
    handoff,
    onClose,
}: {
    deps: WorkbenchDeps;
    item: WorkItem;
    viewer: string | null;
    handoff: HandoffController;
    onClose: () => void;
}): ReactElement {
    const { t } = useTranslation();
    const { store, notify, openExternal } = deps;
    const { detail, loading, error, reload } = useItemDetail(store, item, (reason) => notify({ message: t("detail.loadFailed"), error: reason }));
    const [writing, setWriting] = useState<WriteActionType | null>(null);

    const kinds = handoffKinds(item, viewer);
    const mine = viewer !== null && item.author === viewer;
    const permission = detail?.viewerPermission ?? null;
    const isPr = item.kind === "pr";
    // Trust the freshly loaded state over the list's (the item may have changed since).
    const state = detail ? (detail.state === "MERGED" ? "merged" : detail.state === "CLOSED" ? "closed" : "open") : item.state;
    const writeItems: WriteActionType[] = [];
    if (detail) {
        writeItems.push("comment");
        if (state === "open") {
            if (isPr && !mine) writeItems.push("approve", "request-changes");
            if (isPr && item.isDraft && (mine || canWrite(permission))) writeItems.push("ready");
            if (isPr && !item.isDraft && canMerge(permission)) writeItems.push("merge");
        }
        if (canWrite(permission)) writeItems.push("add-labels");
        if (state === "open" && (mine || canWrite(permission))) writeItems.push("close");
        // Merged PRs cannot be reopened.
        if (state === "closed" && (mine || canWrite(permission))) writeItems.push("reopen");
    }

    async function confirmWrite(action: WriteAction): Promise<void> {
        try {
            await runWriteAction(store.gh, { kind: item.kind, repo: item.repo, number: item.number }, action);
            notify({ message: t(`write.${action.type}.done`), variant: "success", durationMs: 3000 });
            reload();
            deps.repoCache.invalidateRepo(item.repo);
            void store.refresh();
        } catch (reason) {
            notify({ message: t("write.failed"), error: reason });
            throw reason;
        }
    }

    return (
        <aside aria-label={t("detail.label")} className="flex h-full min-h-0 flex-col">
            <header className="flex items-start gap-2 px-5 pt-5 pb-3">
                <span className="pt-0.5">
                    <ItemKindIcon kind={item.kind} draft={item.isDraft} state={state} closeReason={item.closeReason} />
                </span>
                <div className="min-w-0 flex-1">
                    <h2 className="m-0 mb-1.5 text-[15px] leading-snug font-semibold">{item.title}</h2>
                    <ItemMeta item={item} />
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                    <Button variant="ghost" size="icon-sm" aria-label={t("detail.refresh")} onClick={reload} disabled={loading}>
                        <Octicon name="sync" className={loading ? "animate-spin" : undefined} />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("detail.openOnGithub")} onClick={() => openExternal(item.url)}>
                        <Octicon name="external" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("common.close")} onClick={onClose}>
                        <Octicon name="x" />
                    </Button>
                </div>
            </header>

            <div className="flex flex-wrap items-center gap-1.5 px-5 pb-3">
                {isPr ? null : <span className="mr-0.5 text-[11px] text-muted-foreground">{t("handoff.issue.lead")}</span>}
                {kinds.map((kind, index) => (
                    <Button
                        key={kind}
                        size="sm"
                        variant={index === 0 ? "primary" : "secondary"}
                        disabled={handoff.busy}
                        onClick={() => handoff.start(kind, item, detail)}
                    >
                        <Octicon name="sparkle" />
                        {t(isPr ? `handoff.${kind}` : `handoff.issue.${kind}`)}
                    </Button>
                ))}
                {writeItems.length ? (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button size="sm" variant="ghost">
                                {t("write.menu")}
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" {...PLUGIN_SCOPE_PROPS}>
                            {writeItems.map((type) => (
                                <Fragment key={type}>
                                    {type === "close" || type === "reopen" ? <DropdownMenuSeparator /> : null}
                                    <DropdownMenuItem
                                        onSelect={() => setWriting(type)}
                                        className={type === "close" ? "text-red-600 dark:text-red-400" : undefined}
                                    >
                                        {t(`write.${type}.menu`)}
                                    </DropdownMenuItem>
                                </Fragment>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8">
                <ItemDetailBody detail={detail} error={error} onOpenLink={openExternal} onRetry={reload} retrying={loading} />
            </div>

            {writing ? (
                <WriteActionDialog
                    type={writing}
                    target={{ kind: item.kind, repo: item.repo, number: item.number }}
                    gh={store.gh}
                    onClose={() => setWriting(null)}
                    onConfirm={confirmWrite}
                />
            ) : null}
        </aside>
    );
}

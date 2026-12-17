import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { buildHandoffPrompt, handoffKinds } from "../../../domain/handoff-prompts";
import type { PreviewRequest } from "../../../domain/workbench-store";
import { ModalDialog } from "../../../shared/components/modal-dialog";
import { Octicon } from "../../../shared/components/octicon";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { ItemDetailBody } from "../../workbench/components/item-detail-body";
import { ItemMeta } from "../../workbench/components/item-heading";
import { useItemDetail } from "../../workbench/hooks/use-item-detail";

/**
 * Full details of a PR or issue picked in the side panel, without leaving the conversation.
 * AI suggestions go into this conversation's input; "Open in workbench" jumps to the page.
 */
export function ItemPreviewDialog({ deps, request, viewer }: { deps: WorkbenchDeps; request: PreviewRequest; viewer: string | null }): ReactElement {
    const { t, locale } = useTranslation();
    const { item, inClone } = request;
    const { store, notify, openExternal } = deps;
    const { detail, error, loading, reload } = useItemDetail(store, item, (reason) => notify({ message: t("detail.loadFailed"), error: reason }));
    const close = () => store.openPreview(null);

    const icon =
        item.kind === "issue"
            ? item.state === "open"
                ? "issue"
                : "issue-closed"
            : item.state === "merged"
              ? "merge"
              : item.state === "closed"
                ? "pr-closed"
                : item.isDraft
                  ? "pr-draft"
                  : "pr";
    const kinds = handoffKinds(item, viewer);
    const isIssue = item.kind === "issue";

    return (
        <ModalDialog
            size="xl"
            fixedHeight
            icon={icon}
            title={item.title}
            headerExtra={<ItemMeta item={item} />}
            closeLabel={t("common.close")}
            onClose={close}
            bodyClassName="px-4"
            footer={
                <div className="flex w-full flex-wrap items-center gap-2">
                    <span className="mr-1 text-[11px] text-muted-foreground">{t(isIssue ? "handoff.issue.lead" : "preview.askAi")}</span>
                    {kinds.map((kind) => (
                        <Button
                            key={kind}
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                                deps.insertPrompt(buildHandoffPrompt({ kind, item, detail, inClone, locale }));
                                close();
                            }}
                        >
                            <Octicon name="sparkle" />
                            {t(isIssue ? `handoff.issue.${kind}` : `handoff.${kind}`)}
                        </Button>
                    ))}
                    <div className="ml-auto flex items-center gap-1.5">
                        <Button size="sm" variant="ghost" aria-label={t("detail.refresh")} onClick={reload} disabled={loading}>
                            <Octicon name="sync" className={loading ? "animate-spin" : undefined} />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openExternal(item.url)}>
                            <Octicon name="external" />
                            {t("detail.openOnGithub")}
                        </Button>
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                                store.focus(item);
                                deps.openWorkbench();
                                close();
                            }}
                        >
                            <Octicon name="screen-full" />
                            {t("preview.openWorkbench")}
                        </Button>
                    </div>
                </div>
            }
        >
            <ItemDetailBody detail={detail} error={error} onOpenLink={openExternal} onRetry={reload} retrying={loading} layout="split" />
        </ModalDialog>
    );
}

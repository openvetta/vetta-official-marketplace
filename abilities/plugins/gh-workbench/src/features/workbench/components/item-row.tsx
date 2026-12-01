import { useTranslation } from "@vetta-org/plugin-sdk";
import { cn } from "@vetta-org/ui";
import { memo, type ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import type { AttentionReason } from "../../../domain/inbox";
import { CiBadge } from "../../../shared/components/ci-badge";
import { ItemKindIcon } from "../../../shared/components/item-kind-icon";
import { LabelChip } from "../../../shared/components/label-chip";
import { Octicon } from "../../../shared/components/octicon";
import { ReviewBadge } from "../../../shared/components/review-badge";
import { relativeTime } from "../../../shared/formatters/relative-time";

const REASON_TONE: Record<AttentionReason, string> = {
    "review-requested": "bg-primary/12 text-primary",
    "ci-failing": "bg-red-500/12 text-red-600 dark:text-red-400",
    "changes-requested": "bg-amber-500/14 text-amber-700 dark:text-amber-400",
    approved: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    mentioned: "bg-muted text-muted-foreground",
    assigned: "bg-muted text-muted-foreground",
};

/** When the row's time refers to: closing / merging for finished items, otherwise the last update. */
function rowTime(item: WorkItem): { key: string; at: string } {
    if (item.state === "merged" && item.closedAt) return { key: "row.merged", at: item.closedAt };
    if (item.state === "closed" && item.closedAt) return { key: "row.closed", at: item.closedAt };
    return { key: "row.updated", at: item.updatedAt };
}

/**
 * One PR / issue in a list. Clicking selects it for the detail pane. Memoised and rendered with
 * `content-visibility: auto`, so long paged lists stay cheap to scroll and to re-render.
 */
export const ItemRow = memo(function ItemRow({
    item,
    selected,
    reasons,
    showCommunity,
    hideRepo,
    onSelect,
}: {
    item: WorkItem;
    selected: boolean;
    reasons?: AttentionReason[];
    showCommunity?: boolean;
    /** Inside a single-repository list the repository name is noise; show `#123` only. */
    hideRepo?: boolean;
    onSelect: (item: WorkItem) => void;
}): ReactElement {
    const { t, locale } = useTranslation();
    const time = rowTime(item);
    const finished = item.state !== "open";
    const firstTimer = item.authorAssociation === "FIRST_TIME_CONTRIBUTOR" || item.authorAssociation === "FIRST_TIMER";
    return (
        <button
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(item)}
            className={cn(
                "flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors [contain-intrinsic-size:auto_56px] [content-visibility:auto]",
                selected ? "bg-accent" : "hover:bg-accent/50",
            )}
        >
            <span className="pt-0.5">
                <ItemKindIcon kind={item.kind} draft={item.isDraft} state={item.state} closeReason={item.closeReason} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start gap-2">
                    <span className={cn("min-w-0 flex-1 text-[13px] leading-snug font-medium", finished ? "text-foreground/75" : "text-foreground")}>{item.title}</span>
                    <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                        {finished ? null : <CiBadge ci={item.ci} />}
                        {item.comments > 0 ? (
                            <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums">
                                <Octicon name="comment" className="size-3" />
                                {item.comments}
                            </span>
                        ) : null}
                    </span>
                </span>
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">{hideRepo ? `#${item.number}` : `${item.repo}#${item.number}`}</span>
                    {item.author ? <span>· @{item.author}</span> : null}
                    <span>· {t(time.key, { time: relativeTime(time.at, locale) })}</span>
                    {showCommunity && firstTimer ? (
                        <span className="rounded-full bg-violet-500/12 px-1.5 py-px text-violet-600 dark:text-violet-400">{t("community.firstTime")}</span>
                    ) : null}
                    {finished ? null : <ReviewBadge decision={item.reviewDecision} />}
                    {reasons?.map((reason) => (
                        <span key={reason} className={cn("rounded-full px-1.5 py-px leading-4", REASON_TONE[reason])}>
                            {t(`reason.${reason}`)}
                        </span>
                    ))}
                    {item.labels.slice(0, 3).map((label) => (
                        <LabelChip key={label.name} label={label} />
                    ))}
                </span>
            </span>
        </button>
    );
});

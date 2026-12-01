import { useTranslation } from "@vetta-org/plugin-sdk";
import { cn } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ItemDetail } from "../../../domain/item-detail";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";
import { relativeTime } from "../../../shared/formatters/relative-time";

/** For finished items: merged / closed, by whom and when — the first thing worth knowing. */
export function ItemStateBanner({ detail }: { detail: ItemDetail }): ReactElement | null {
    const { t, locale } = useTranslation();
    if (detail.state === "OPEN") return null;
    const merged = detail.state === "MERGED";
    const notPlanned = detail.kind === "issue" && (detail.stateReason === "NOT_PLANNED" || detail.stateReason === "DUPLICATE");
    const at = merged ? detail.mergedAt : detail.closedAt;
    const by = merged ? detail.mergedBy : detail.closedBy;
    let key: string;
    let icon: OcticonName;
    let tone: string;
    if (merged) {
        key = "banner.merged";
        icon = "merge";
        tone = "bg-violet-500/10 text-violet-700 dark:text-violet-300";
    } else if (detail.kind === "pr") {
        key = "banner.prClosed";
        icon = "pr-closed";
        tone = "bg-red-500/10 text-red-700 dark:text-red-300";
    } else if (notPlanned) {
        key = detail.stateReason === "DUPLICATE" ? "banner.duplicate" : "banner.notPlanned";
        icon = "skip";
        tone = "bg-muted text-muted-foreground";
    } else {
        key = "banner.completed";
        icon = "issue-closed";
        tone = "bg-violet-500/10 text-violet-700 dark:text-violet-300";
    }
    return (
        <div className={cn("mx-2 mt-3 flex items-center gap-2 rounded-xl px-3 py-2 text-xs", tone)}>
            <Octicon name={icon} className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1">
                {t(key)}
                {by ? <span className="opacity-80"> · @{by}</span> : null}
                {at ? <span className="opacity-80"> · {relativeTime(at, locale)}</span> : null}
            </span>
        </div>
    );
}

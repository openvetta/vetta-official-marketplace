import type { ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import { CiBadge } from "../../../shared/components/ci-badge";
import { LabelChip } from "../../../shared/components/label-chip";
import { Octicon } from "../../../shared/components/octicon";
import { ReviewBadge } from "../../../shared/components/review-badge";

/** Repo/number, author, branch, CI and review state, then labels — the line under an item title. */
export function ItemMeta({ item }: { item: WorkItem }): ReactElement {
    return (
        <div className="flex flex-col gap-1.5">
            <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
                <span className="tabular-nums">
                    {item.repo}#{item.number}
                </span>
                {item.author ? <span>· @{item.author}</span> : null}
                {item.kind === "pr" && item.headRef ? (
                    <span className="flex items-center gap-0.5 font-mono">
                        · <Octicon name="branch" className="size-3" />
                        {item.headRef} → {item.baseRef}
                    </span>
                ) : null}
                {item.kind === "pr" ? (
                    <span className="tabular-nums">
                        · <span className="text-emerald-600 dark:text-emerald-400">+{item.additions}</span> <span className="text-red-600 dark:text-red-400">-{item.deletions}</span>
                    </span>
                ) : null}
                <CiBadge ci={item.ci} />
                <ReviewBadge decision={item.reviewDecision} />
            </p>
            {item.labels.length ? (
                <div className="flex flex-wrap gap-1">
                    {item.labels.map((label) => (
                        <LabelChip key={label.name} label={label} />
                    ))}
                </div>
            ) : null}
        </div>
    );
}

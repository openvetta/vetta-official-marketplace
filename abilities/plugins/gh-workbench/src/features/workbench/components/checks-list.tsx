import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { CheckEntry, CheckOutcome } from "../../../domain/item-detail";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";

const ICON: Record<CheckOutcome, { name: OcticonName; className: string }> = {
    success: { name: "check-fill", className: "text-emerald-500" },
    failure: { name: "x-fill", className: "text-red-500" },
    pending: { name: "dot", className: "text-amber-500" },
    skipped: { name: "skip", className: "text-muted-foreground" },
    neutral: { name: "skip", className: "text-muted-foreground" },
};

const ORDER: Record<CheckOutcome, number> = { failure: 0, pending: 1, success: 2, neutral: 3, skipped: 4 };

/** Status checks of the PR head, failures first; each links to its run. */
export function ChecksList({ checks, onOpen }: { checks: CheckEntry[]; onOpen: (url: string) => void }): ReactElement {
    const { t } = useTranslation();
    if (!checks.length) return <p className="m-0 text-xs text-muted-foreground">{t("detail.checks.none")}</p>;
    const sorted = [...checks].sort((a, b) => ORDER[a.outcome] - ORDER[b.outcome]);
    return (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {sorted.map((check, index) => (
                <li key={`${check.name}-${index}`} className="flex items-center gap-2 text-xs">
                    <Octicon name={ICON[check.outcome].name} className={ICON[check.outcome].className} label={t(`check.${check.outcome}`)} />
                    <span className="min-w-0 flex-1 truncate">{check.name}</span>
                    {check.url ? (
                        <Button variant="ghost" size="icon-xs" aria-label={t("detail.openCheck", { name: check.name })} onClick={() => onOpen(check.url ?? "")}>
                            <Octicon name="external" />
                        </Button>
                    ) : null}
                </li>
            ))}
        </ul>
    );
}

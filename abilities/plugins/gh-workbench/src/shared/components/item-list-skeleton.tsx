import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";

const WIDTHS = ["w-4/5", "w-3/5", "w-11/12", "w-2/3", "w-3/4", "w-1/2"];

/** Placeholder rows shaped like ItemRow, so the list does not jump when results arrive. */
export function ItemListSkeleton({ rows = 5 }: { rows?: number }): ReactElement {
    const { t } = useTranslation();
    return (
        <div role="status" aria-label={t("common.loading")} className="flex flex-col gap-0.5">
            {Array.from({ length: rows }, (_, index) => (
                <div key={index} className="flex items-start gap-2.5 px-2.5 py-2.5" aria-hidden>
                    <span className="mt-0.5 size-4 shrink-0 animate-pulse rounded-full bg-muted" />
                    <span className="flex min-w-0 flex-1 flex-col gap-2">
                        <span className={`h-3 animate-pulse rounded-full bg-muted ${WIDTHS[index % WIDTHS.length]}`} />
                        <span className="h-2.5 w-2/5 animate-pulse rounded-full bg-muted/70" />
                    </span>
                </div>
            ))}
        </div>
    );
}

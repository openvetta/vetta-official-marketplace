import type { ReactElement } from "react";

/** Grey blocks shaped like the stats and branch cards while the first answer is on its way. */
export function CardsSkeleton(): ReactElement {
    return (
        <div className="flex flex-col gap-2" aria-hidden>
            <div className="h-36 animate-pulse rounded-2xl bg-muted/60" />
            <div className="h-24 animate-pulse rounded-2xl bg-muted/40" />
        </div>
    );
}

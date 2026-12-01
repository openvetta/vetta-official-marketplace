import type { ReactElement } from "react";
import type { Label } from "../../domain/github-types";

/** A repository label: GitHub's own colour on the dot, theme colours on the text. */
export function LabelChip({ label }: { label: Label }): ReactElement {
    return (
        <span className="inline-flex max-w-40 items-center gap-1 rounded-full bg-muted px-1.5 py-px text-[11px] leading-4 text-muted-foreground">
            {/* Data-driven colour: the one inline style, since GitHub picks it per label. */}
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: `#${label.color}` }} />
            <span className="truncate">{label.name}</span>
        </span>
    );
}

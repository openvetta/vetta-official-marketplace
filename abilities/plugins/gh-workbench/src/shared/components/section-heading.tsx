import type { ReactElement, ReactNode } from "react";

export function SectionHeading({ title, count, action }: { title: string; count?: number; action?: ReactNode }): ReactElement {
    return (
        <div className="flex items-center gap-2 px-2 pt-4 pb-1.5">
            <h3 className="m-0 text-xs font-medium text-muted-foreground">{title}</h3>
            {count !== undefined ? <span className="text-[11px] text-muted-foreground/70 tabular-nums">{count}</span> : null}
            {action ? <div className="ml-auto">{action}</div> : null}
        </div>
    );
}

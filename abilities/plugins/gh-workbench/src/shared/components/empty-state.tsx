import type { ReactElement, ReactNode } from "react";
import { Octicon, type OcticonName } from "./octicon";

export function EmptyState({ icon, title, children }: { icon: OcticonName; title: string; children?: ReactNode }): ReactElement {
    return (
        <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <Octicon name={icon} className="size-6 text-muted-foreground/60" />
            <p className="m-0 text-sm font-medium">{title}</p>
            {children ? <div className="max-w-sm text-xs leading-relaxed text-muted-foreground">{children}</div> : null}
        </div>
    );
}

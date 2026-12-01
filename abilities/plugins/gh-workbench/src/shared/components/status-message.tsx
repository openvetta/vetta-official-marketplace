import { cn } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import { Octicon, type OcticonName } from "./octicon";

export type StatusTone = "neutral" | "success" | "info" | "warning" | "danger";

const BUBBLE: Record<StatusTone, string> = {
    neutral: "bg-muted text-muted-foreground",
    success: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    info: "bg-primary/10 text-primary",
    warning: "bg-amber-500/14 text-amber-600 dark:text-amber-400",
    danger: "bg-red-500/12 text-red-600 dark:text-red-400",
};

const HALO: Record<StatusTone, string> = {
    neutral: "bg-muted/50",
    success: "bg-emerald-500/6",
    info: "bg-primary/5",
    warning: "bg-amber-500/7",
    danger: "bg-red-500/6",
};

/**
 * The one look for empty, error and blocked states: a tinted icon bubble on a soft halo, a
 * title, a sentence of explanation, then actions. `compact` fits the narrow side panel.
 */
export function StatusMessage({
    icon,
    tone = "neutral",
    title,
    children,
    actions,
    footer,
    compact = false,
    role,
}: {
    icon: OcticonName;
    tone?: StatusTone;
    title: string;
    children?: ReactNode;
    actions?: ReactNode;
    /** Below the actions, e.g. technical details. */
    footer?: ReactNode;
    compact?: boolean;
    role?: "alert" | "status";
}): ReactElement {
    return (
        <div
            role={role}
            className={cn("flex flex-col items-center text-center", compact ? "gap-2.5 px-3 py-7" : "gap-3 px-6 py-14")}
        >
            <span className={cn("flex items-center justify-center rounded-full", HALO[tone], compact ? "size-14" : "size-20")}>
                <span className={cn("flex items-center justify-center rounded-2xl", BUBBLE[tone], compact ? "size-9" : "size-12")}>
                    <Octicon name={icon} className={compact ? "size-4" : "size-5"} />
                </span>
            </span>
            <div className={cn("flex flex-col gap-1", compact ? "max-w-64" : "max-w-sm")}>
                <p className={cn("m-0 font-semibold text-foreground", compact ? "text-[13px]" : "text-sm")}>{title}</p>
                {children ? <div className="text-xs leading-relaxed text-muted-foreground">{children}</div> : null}
            </div>
            {actions ? <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{actions}</div> : null}
            {footer}
        </div>
    );
}

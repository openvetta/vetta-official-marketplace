import type { ReactElement, ReactNode } from "react";
import type { OcticonName } from "./octicon";
import { StatusMessage, type StatusTone } from "./status-message";

/** Nothing to show (yet): a calm, neutral message with optional actions. */
export function EmptyState({
    icon,
    title,
    children,
    actions,
    tone = "neutral",
    compact,
}: {
    icon: OcticonName;
    title: string;
    children?: ReactNode;
    actions?: ReactNode;
    tone?: StatusTone;
    compact?: boolean;
}): ReactElement {
    return (
        <StatusMessage icon={icon} tone={tone} title={title} actions={actions} compact={compact} role="status">
            {children}
        </StatusMessage>
    );
}

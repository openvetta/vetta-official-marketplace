import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import { describeFailure, type FailureKind } from "../../domain/failure";
import { Octicon, type OcticonName } from "./octicon";
import { StatusMessage, type StatusTone } from "./status-message";

const LOOK: Record<FailureKind, { icon: OcticonName; tone: StatusTone }> = {
    offline: { icon: "cloud-offline", tone: "warning" },
    timeout: { icon: "stopwatch", tone: "warning" },
    "rate-limit": { icon: "hourglass", tone: "warning" },
    "not-found": { icon: "telescope", tone: "neutral" },
    forbidden: { icon: "shield-lock", tone: "warning" },
    auth: { icon: "key", tone: "info" },
    disabled: { icon: "no-entry", tone: "info" },
    "not-installed": { icon: "plug", tone: "info" },
    unknown: { icon: "alert", tone: "danger" },
};

/**
 * A failed load, explained in plain words: what probably went wrong, what to do about it,
 * a retry button and (folded away) the raw message for bug reports.
 */
export function FailureMessage({
    error,
    onRetry,
    retrying = false,
    compact = false,
    extraActions,
}: {
    error: unknown;
    onRetry?: () => void;
    retrying?: boolean;
    compact?: boolean;
    extraActions?: ReactNode;
}): ReactElement {
    const { t } = useTranslation();
    const failure = describeFailure(error);
    const look = LOOK[failure.kind];
    return (
        <StatusMessage
            role="alert"
            compact={compact}
            icon={look.icon}
            tone={look.tone}
            title={t(`failure.${failure.kind}.title`)}
            actions={
                onRetry || extraActions ? (
                    <>
                        {onRetry ? (
                            <Button size="sm" variant="secondary" onClick={onRetry} disabled={retrying}>
                                <Octicon name="sync" className={retrying ? "animate-spin" : undefined} />
                                {t("failure.retry")}
                            </Button>
                        ) : null}
                        {extraActions}
                    </>
                ) : undefined
            }
            footer={
                failure.detail ? (
                    <details className="group mt-1 w-full max-w-sm text-left">
                        <summary className="flex cursor-pointer list-none items-center justify-center gap-1 text-[11px] text-muted-foreground/80 select-none hover:text-muted-foreground [&::-webkit-details-marker]:hidden">
                            {t("failure.details")}
                            <Octicon name="chevron-down" className="size-3 transition-transform group-open:rotate-180" />
                        </summary>
                        <pre className="m-0 mt-2 max-h-32 overflow-auto rounded-lg bg-muted/70 px-2.5 py-2 font-mono text-[10.5px] leading-relaxed break-all whitespace-pre-wrap text-muted-foreground">
                            {failure.detail}
                        </pre>
                    </details>
                ) : null
            }
        >
            {t(`failure.${failure.kind}.body`)}
        </StatusMessage>
    );
}

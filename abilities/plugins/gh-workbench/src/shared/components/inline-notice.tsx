import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, cn } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { describeFailure } from "../../domain/failure";
import { Octicon } from "./octicon";

/**
 * A one-line warning above content that is still useful (e.g. a refresh failed, so the list
 * shows the previous result). Says what happened in plain words and offers a retry.
 */
export function InlineNotice({
    error,
    message,
    onRetry,
    retrying = false,
    className,
}: {
    error: unknown;
    /** Overrides the sentence; the failure kind still picks the explanation in the tooltip. */
    message?: string;
    onRetry?: () => void;
    retrying?: boolean;
    className?: string;
}): ReactElement {
    const { t } = useTranslation();
    const failure = describeFailure(error);
    return (
        <div
            role="alert"
            title={failure.detail}
            className={cn("flex items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300", className)}
        >
            <Octicon name="alert" className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 leading-snug">{message ?? t(`failure.${failure.kind}.title`)}</span>
            {onRetry ? (
                <Button variant="ghost" size="xs" onClick={onRetry} disabled={retrying} className="shrink-0 text-inherit">
                    <Octicon name="sync" className={cn("size-3", retrying && "animate-spin")} />
                    {t("failure.retry")}
                </Button>
            ) : null}
        </div>
    );
}

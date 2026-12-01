import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { ReviewDecision } from "../../domain/github-types";

const TONE: Record<Exclude<ReviewDecision, null>, string> = {
    APPROVED: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    CHANGES_REQUESTED: "bg-red-500/12 text-red-600 dark:text-red-400",
    REVIEW_REQUIRED: "bg-muted text-muted-foreground",
};

export function ReviewBadge({ decision }: { decision: ReviewDecision }): ReactElement | null {
    const { t } = useTranslation();
    if (!decision) return null;
    return <span className={`rounded-full px-1.5 py-px text-[11px] leading-4 ${TONE[decision]}`}>{t(`review.${decision}`)}</span>;
}

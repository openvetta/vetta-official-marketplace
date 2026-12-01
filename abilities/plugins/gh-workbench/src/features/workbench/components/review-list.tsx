import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { ReviewEntry } from "../../../domain/item-detail";
import { relativeTime } from "../../../shared/formatters/relative-time";

const TONE: Record<string, string> = {
    APPROVED: "text-emerald-600 dark:text-emerald-400",
    CHANGES_REQUESTED: "text-red-600 dark:text-red-400",
};

/** Latest review per reviewer. */
export function ReviewList({ reviews }: { reviews: ReviewEntry[] }): ReactElement {
    const { t, locale } = useTranslation();
    if (!reviews.length) return <p className="m-0 text-xs text-muted-foreground">{t("detail.reviews.none")}</p>;
    return (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {reviews.map((review, index) => (
                <li key={`${review.author}-${index}`} className="flex items-center gap-2 text-xs">
                    <span className="font-medium">@{review.author ?? "ghost"}</span>
                    <span className={TONE[review.state] ?? "text-muted-foreground"}>{t(`reviewState.${review.state}`)}</span>
                    {review.submittedAt ? <span className="ml-auto text-muted-foreground">{relativeTime(review.submittedAt, locale)}</span> : null}
                </li>
            ))}
        </ul>
    );
}

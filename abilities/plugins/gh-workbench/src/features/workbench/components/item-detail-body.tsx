import { useTranslation } from "@vetta-org/plugin-sdk";
import { Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ItemDetail } from "../../../domain/item-detail";
import { FailureMessage } from "../../../shared/components/failure-message";
import { MarkdownBody } from "../../../shared/components/markdown-body";
import { SectionHeading } from "../../../shared/components/section-heading";
import { ChecksList } from "./checks-list";
import { CommentList } from "./comment-list";
import { FileList } from "./file-list";
import { ItemStateBanner } from "./item-state-banner";
import { ReviewList } from "./review-list";

/** Description (Markdown), checks, reviews, files and comments of one PR or issue. */
export function ItemDetailBody({
    detail,
    error,
    onOpenLink,
    onRetry,
    retrying = false,
    layout = "stack",
}: {
    detail: ItemDetail | null;
    error: string | null;
    onOpenLink: (url: string) => void;
    onRetry?: () => void;
    retrying?: boolean;
    /** `split` puts checks / reviews / files in a side column (wide dialogs). */
    layout?: "stack" | "split";
}): ReactElement {
    const { t } = useTranslation();
    if (error && !detail) {
        return <FailureMessage compact error={new Error(error)} onRetry={onRetry} retrying={retrying} />;
    }
    if (!detail) {
        return (
            <div className="flex justify-center py-12">
                <Spin className="text-muted-foreground" label={t("common.loading")} />
            </div>
        );
    }
    const isPr = detail.kind === "pr";
    const description = (
        <section aria-label={t("detail.description")}>
            <ItemStateBanner detail={detail} />
            <SectionHeading title={t("detail.description")} />
            <div className="px-2">
                {detail.body.trim() ? (
                    <MarkdownBody source={detail.body} onOpenLink={onOpenLink} />
                ) : (
                    <p className="m-0 text-xs text-muted-foreground">{t("detail.noDescription")}</p>
                )}
            </div>
        </section>
    );
    const comments = (
        <section aria-label={t("detail.comments")}>
            <SectionHeading title={t("detail.comments")} count={detail.commentTotal} />
            <div className="px-2">
                <CommentList comments={detail.comments} total={detail.commentTotal} onOpenLink={onOpenLink} />
            </div>
        </section>
    );
    const side = isPr ? (
        <>
            <SectionHeading title={t("detail.checks")} count={detail.checks.length || undefined} />
            <div className="px-2">
                <ChecksList checks={detail.checks} onOpen={onOpenLink} />
            </div>
            <SectionHeading title={t("detail.reviews")} />
            <div className="px-2">
                <ReviewList reviews={detail.reviews} />
            </div>
            <SectionHeading title={t("detail.files")} count={detail.fileTotal} />
            <div className="px-2">
                <FileList files={detail.files} total={detail.fileTotal} />
            </div>
        </>
    ) : detail.assignees.length ? (
        <>
            <SectionHeading title={t("detail.assignees")} />
            <p className="m-0 px-2 text-xs">{detail.assignees.map((login) => `@${login}`).join(", ")}</p>
        </>
    ) : null;

    if (layout === "split" && side) {
        return (
            <div className="grid grid-cols-[minmax(0,1fr)_17rem] gap-6">
                <div className="flex min-w-0 flex-col">
                    {description}
                    {comments}
                </div>
                <aside className="flex min-w-0 flex-col self-start rounded-2xl bg-muted/40 px-2 pb-4">{side}</aside>
            </div>
        );
    }
    return (
        <div className="flex flex-col">
            {description}
            {side}
            {comments}
        </div>
    );
}

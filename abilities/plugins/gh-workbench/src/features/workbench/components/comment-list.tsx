import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { CommentEntry } from "../../../domain/item-detail";
import { MarkdownBody } from "../../../shared/components/markdown-body";
import { relativeTime } from "../../../shared/formatters/relative-time";

/** The most recent comments, newest last, rendered as GitHub Markdown. */
export function CommentList({ comments, total, onOpenLink }: { comments: CommentEntry[]; total: number; onOpenLink: (url: string) => void }): ReactElement {
    const { t, locale } = useTranslation();
    if (!comments.length) return <p className="m-0 text-xs text-muted-foreground">{t("detail.comments.none")}</p>;
    return (
        <div className="flex flex-col gap-2">
            {total > comments.length ? <p className="m-0 text-[11px] text-muted-foreground">{t("detail.comments.earlier", { count: total - comments.length })}</p> : null}
            {comments.map((comment, index) => (
                <article key={`${comment.url}-${index}`} className="rounded-xl bg-muted/50 px-3 py-2.5">
                    <header className="mb-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground">@{comment.author ?? "ghost"}</span>
                        <span>{relativeTime(comment.createdAt, locale)}</span>
                    </header>
                    <MarkdownBody source={comment.body} onOpenLink={onOpenLink} className="text-xs" />
                </article>
            ))}
        </div>
    );
}

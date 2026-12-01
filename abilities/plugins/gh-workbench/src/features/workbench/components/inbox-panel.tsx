import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import type { AttentionItem } from "../../../domain/inbox";
import { EmptyState } from "../../../shared/components/empty-state";
import { ItemSection } from "./item-section";

/** "Needs me": review requests, my blocked or mergeable PRs, then mentions and assignments. */
export function InboxPanel({
    attention,
    selectedKey,
    onSelect,
}: {
    attention: AttentionItem[];
    selectedKey: string | null;
    onSelect: (item: WorkItem) => void;
}): ReactElement {
    const { t } = useTranslation();
    if (!attention.length) {
        return (
            <EmptyState icon="check-circle" tone="success" title={t("inbox.empty.title")}>
                {t("inbox.empty.body")}
            </EmptyState>
        );
    }
    const reviews = attention.filter((entry) => entry.reasons.includes("review-requested"));
    const mine = attention.filter(
        (entry) =>
            !entry.reasons.includes("review-requested") &&
            entry.reasons.some((reason) => reason === "ci-failing" || reason === "changes-requested" || reason === "approved"),
    );
    const rest = attention.filter((entry) => !reviews.includes(entry) && !mine.includes(entry));
    return (
        <div className="flex flex-col">
            <ItemSection title={t("inbox.section.review")} entries={reviews} selectedKey={selectedKey} onSelect={onSelect} />
            <ItemSection title={t("inbox.section.mine")} entries={mine} selectedKey={selectedKey} onSelect={onSelect} />
            <ItemSection title={t("inbox.section.mentions")} entries={rest} selectedKey={selectedKey} onSelect={onSelect} />
        </div>
    );
}

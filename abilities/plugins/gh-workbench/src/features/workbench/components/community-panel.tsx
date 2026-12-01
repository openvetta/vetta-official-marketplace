import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import type { CommunityBuckets } from "../../../domain/inbox";
import { EmptyState } from "../../../shared/components/empty-state";
import { ItemSection } from "./item-section";

/** Outside contributions and items nobody has touched for a while. */
export function CommunityPanel({
    buckets,
    staleDays,
    selectedKey,
    onSelect,
}: {
    buckets: CommunityBuckets;
    staleDays: number;
    selectedKey: string | null;
    onSelect: (item: WorkItem) => void;
}): ReactElement {
    const { t } = useTranslation();
    if (!buckets.contributions.length && !buckets.stale.length) {
        return (
            <EmptyState icon="people" title={t("community.empty.title")}>
                {t("community.empty.body")}
            </EmptyState>
        );
    }
    return (
        <div className="flex flex-col">
            <ItemSection
                title={t("community.section.contributions")}
                entries={buckets.contributions.map((item) => ({ item }))}
                selectedKey={selectedKey}
                showCommunity
                onSelect={onSelect}
            />
            <ItemSection
                title={t("community.section.stale", { days: staleDays })}
                entries={buckets.stale.map((item) => ({ item }))}
                selectedKey={selectedKey}
                showCommunity
                onSelect={onSelect}
            />
        </div>
    );
}

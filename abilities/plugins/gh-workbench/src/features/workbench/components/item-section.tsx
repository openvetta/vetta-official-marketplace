import type { ReactElement } from "react";
import type { WorkItem } from "../../../domain/github-types";
import type { AttentionReason } from "../../../domain/inbox";
import { SectionHeading } from "../../../shared/components/section-heading";
import { ItemRow } from "./item-row";

export interface SectionEntry {
    item: WorkItem;
    reasons?: AttentionReason[];
}

/** A titled group of rows; renders nothing when empty so the page only shows what needs attention. */
export function ItemSection({
    title,
    entries,
    selectedKey,
    showCommunity,
    onSelect,
}: {
    title: string;
    entries: SectionEntry[];
    selectedKey: string | null;
    showCommunity?: boolean;
    onSelect: (item: WorkItem) => void;
}): ReactElement | null {
    if (!entries.length) return null;
    return (
        <section aria-label={title}>
            <SectionHeading title={title} count={entries.length} />
            <div className="flex flex-col gap-0.5">
                {entries.map((entry) => (
                    <ItemRow
                        key={entry.item.key}
                        item={entry.item}
                        reasons={entry.reasons}
                        selected={entry.item.key === selectedKey}
                        showCommunity={showCommunity}
                        onSelect={onSelect}
                    />
                ))}
            </div>
        </section>
    );
}

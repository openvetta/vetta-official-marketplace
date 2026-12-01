import type { GhClient } from "./gh-client";
import { INBOX_QUERY, inboxSearches } from "./github-queries";
import { isCiFailing, isCommunityAuthor, toWorkItem, type WorkItem } from "./github-types";

/** Everything one refresh fetched; cached so the page opens instantly with the last result. */
export interface InboxSnapshot {
    viewer: string;
    fetchedAt: number;
    review: WorkItem[];
    mine: WorkItem[];
    mentions: WorkItem[];
    assigned: WorkItem[];
    board: WorkItem[];
    boardTotal: number;
}

interface SearchResult {
    nodes: unknown[];
    issueCount?: number;
}

interface InboxResponse {
    viewer: { login: string };
    review: SearchResult;
    mine: SearchResult;
    mentions: SearchResult;
    assigned: SearchResult;
    board: SearchResult;
}

function items(result: SearchResult | undefined): WorkItem[] {
    return (result?.nodes ?? []).map(toWorkItem).filter((item): item is WorkItem => item !== null);
}

export async function fetchInbox(gh: GhClient, scopes: readonly string[], now = Date.now()): Promise<InboxSnapshot> {
    const data = await gh.graphql<InboxResponse>(INBOX_QUERY, { ...inboxSearches(scopes) });
    return {
        viewer: data.viewer.login,
        fetchedAt: now,
        review: items(data.review),
        mine: items(data.mine),
        mentions: items(data.mentions),
        assigned: items(data.assigned),
        board: items(data.board),
        boardTotal: data.board.issueCount ?? data.board.nodes.length,
    };
}

/** Why an item needs the user; one item can have several reasons. */
export type AttentionReason = "review-requested" | "ci-failing" | "changes-requested" | "approved" | "mentioned" | "assigned";

export interface AttentionItem {
    item: WorkItem;
    reasons: AttentionReason[];
}

/**
 * The "needs me" list: review requests, my PRs that are blocked or ready to merge, mentions and
 * assignments. Drafts I authored only surface when CI fails.
 */
export function attentionItems(snapshot: InboxSnapshot): AttentionItem[] {
    const byKey = new Map<string, AttentionItem>();
    const add = (item: WorkItem, reason: AttentionReason) => {
        const entry = byKey.get(item.key) ?? { item, reasons: [] };
        if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
        byKey.set(item.key, entry);
    };
    for (const item of snapshot.review) add(item, "review-requested");
    for (const item of snapshot.mine) {
        if (isCiFailing(item.ci)) add(item, "ci-failing");
        if (item.isDraft) continue;
        if (item.reviewDecision === "CHANGES_REQUESTED") add(item, "changes-requested");
        else if (item.reviewDecision === "APPROVED" && item.ci !== "PENDING") add(item, "approved");
    }
    for (const item of snapshot.mentions) if (item.author !== snapshot.viewer) add(item, "mentioned");
    for (const item of snapshot.assigned) add(item, "assigned");
    return [...byKey.values()].sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt));
}

export interface CommunityBuckets {
    /** Outside contributors' open PRs and issues. */
    contributions: WorkItem[];
    /** Board items with no activity for `staleDays`. */
    stale: WorkItem[];
}

export function communityBuckets(snapshot: InboxSnapshot, staleDays: number, now = Date.now()): CommunityBuckets {
    const cutoff = now - staleDays * 24 * 60 * 60 * 1000;
    return {
        contributions: snapshot.board.filter((item) => item.author !== snapshot.viewer && isCommunityAuthor(item.authorAssociation)),
        stale: snapshot.board
            .filter((item) => Date.parse(item.updatedAt) < cutoff)
            .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
    };
}

/** Every distinct item the snapshot knows about, for lookups by key. */
export function allItems(snapshot: InboxSnapshot): Map<string, WorkItem> {
    const map = new Map<string, WorkItem>();
    for (const list of [snapshot.board, snapshot.review, snapshot.mine, snapshot.mentions, snapshot.assigned]) {
        for (const item of list) if (!map.has(item.key)) map.set(item.key, item);
    }
    return map;
}

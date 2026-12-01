import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { CloseReason, ItemState } from "../../domain/github-types";
import { Octicon } from "./octicon";

/**
 * GitHub's state glyphs: open (green), draft (grey), merged (purple), closed PR (red),
 * completed issue (purple) and issue closed as not planned / duplicate (grey).
 */
export function ItemKindIcon({
    kind,
    draft,
    state = "open",
    closeReason = null,
}: {
    kind: "pr" | "issue";
    draft: boolean;
    state?: ItemState;
    closeReason?: CloseReason;
}): ReactElement {
    const { t } = useTranslation();
    if (kind === "issue") {
        if (state === "open") return <Octicon name="issue" className="text-emerald-500" label={t("kind.issue")} />;
        if (closeReason === "not-planned" || closeReason === "duplicate") {
            return <Octicon name="skip" className="text-muted-foreground" label={t(`state.issue.${closeReason}`)} />;
        }
        return <Octicon name="issue-closed" className="text-violet-500" label={t("state.issue.closed")} />;
    }
    if (state === "merged") return <Octicon name="merge" className="text-violet-500" label={t("state.pr.merged")} />;
    if (state === "closed") return <Octicon name="pr-closed" className="text-red-500" label={t("state.pr.closed")} />;
    if (draft) return <Octicon name="pr-draft" className="text-muted-foreground" label={t("kind.draft")} />;
    return <Octicon name="pr" className="text-emerald-500" label={t("kind.pr")} />;
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { Octicon } from "./octicon";

/** Open PR (green), draft PR (grey) or open issue (green), as on GitHub. */
export function ItemKindIcon({ kind, draft }: { kind: "pr" | "issue"; draft: boolean }): ReactElement {
    const { t } = useTranslation();
    if (kind === "issue") return <Octicon name="issue" className="text-emerald-500" label={t("kind.issue")} />;
    if (draft) return <Octicon name="pr-draft" className="text-muted-foreground" label={t("kind.draft")} />;
    return <Octicon name="pr" className="text-emerald-500" label={t("kind.pr")} />;
}

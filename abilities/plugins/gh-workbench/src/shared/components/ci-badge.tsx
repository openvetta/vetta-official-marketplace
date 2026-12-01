import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { CiState } from "../../domain/github-types";
import { Octicon } from "./octicon";

/** CI roll-up as a single coloured glyph; nothing when the commit has no checks. */
export function CiBadge({ ci }: { ci: CiState }): ReactElement | null {
    const { t } = useTranslation();
    if (!ci) return null;
    if (ci === "SUCCESS") return <Octicon name="check" className="text-emerald-500" label={t("ci.success")} />;
    if (ci === "FAILURE" || ci === "ERROR") return <Octicon name="x" className="text-red-500" label={t("ci.failure")} />;
    return <Octicon name="dot" className="text-amber-500" label={t("ci.pending")} />;
}

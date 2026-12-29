import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";

/** Marks the metric block an active alert belongs to; the sentence above names the problem. */
export function AlertMarker(): ReactElement {
  const { t } = useTranslation();
  return (
    <span
      role="img"
      aria-label={t("overview.alertMarker")}
      title={t("overview.alertMarker")}
      className="inline-block size-1.5 shrink-0 rounded-full bg-destructive"
    />
  );
}

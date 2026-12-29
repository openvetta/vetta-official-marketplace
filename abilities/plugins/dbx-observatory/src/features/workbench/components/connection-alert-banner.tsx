import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { AlertEntry, AlertSeverity } from "../../../../service/src/contract";
import { alertCopy } from "../../../shared/i18n/alert-copy";

const SEVERITY_ORDER: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

export function ConnectionAlertBanner({
  alerts,
}: {
  alerts: readonly AlertEntry[];
}): ReactElement | null {
  const { t, locale } = useTranslation();
  if (alerts.length === 0) return null;
  const sorted = [...alerts].sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
      right.updatedAt - left.updatedAt,
  );
  const primary = sorted[0]!;
  const copy = alertCopy(primary, t, locale);
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-xl bg-foreground/[0.04] px-4 py-3"
    >
      <span
        aria-hidden="true"
        className={`mt-[7px] size-1.5 shrink-0 rounded-full ${
          primary.severity === "critical" ? "bg-destructive" : "bg-primary"
        }`}
      />
      <p className="min-w-0 text-[12px] leading-relaxed text-foreground/85">
        {t("overview.alertBanner", { title: copy.title, detail: copy.detail })}
        {sorted.length > 1 ? (
          <span className="ml-1 text-muted-foreground">
            {t("overview.alertBannerMore", { count: sorted.length - 1 })}
          </span>
        ) : null}
      </p>
    </div>
  );
}

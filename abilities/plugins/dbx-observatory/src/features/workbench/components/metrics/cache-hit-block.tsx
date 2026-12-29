import { useTranslation } from "@vetta-org/plugin-sdk";
import { AlertMarker } from "../../../../shared/components/alert-marker";
import type { ReactElement } from "react";
import type { MetricValues } from "../../../../../service/src/contract";
import {
  formatRatioPercent,
  isFiniteNumber,
} from "../../../../shared/formatters/metric-formatters";

export function CacheHitBlock({ values, alert = false }: { values: MetricValues; alert?: boolean }): ReactElement {
  const { t, locale } = useTranslation();
  const ratio = values.cache_hit_ratio;
  const percent = isFiniteNumber(ratio) ? Math.min(100, Math.max(0, ratio * 100)) : null;
  return (
    <section aria-label={t("overview.cacheHit")} className="min-w-0">
      <h3 className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">{t("overview.cacheHit")}{alert ? <AlertMarker /> : null}</h3>
      <p className="mt-1.5 text-[18px] font-semibold tracking-tight tabular-nums text-foreground">
        {formatRatioPercent(ratio, locale)}
      </p>
      {percent !== null ? (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.06]">
          <div className="h-full rounded-full bg-primary/80" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
        {t("overview.cacheHitHint")}
      </p>
    </section>
  );
}

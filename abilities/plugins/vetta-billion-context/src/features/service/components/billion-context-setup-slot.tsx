import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { BillionContext } from "../../../billion-context";
import { countSwitchedOn } from "../../../domain/provider-routing";
import { Button } from "../../../shared/components/button";
import { StatusDot } from "../../../shared/components/status-dot";
import { countKey } from "../../../shared/formatters/count-key";
import { useGatewayProviders } from "../../providers/hooks/use-gateway-providers";
import { useServiceStatus } from "../hooks/use-service-status";
import { isInTransition, phaseTone } from "../service-phase";

/** The ability page's slot: one line saying what is happening now, and the way into the plugin's own page. */
export function BillionContextSetupSlot({ billionContext }: { billionContext: BillionContext }): ReactElement {
  const { t } = useTranslation();
  const { status } = useServiceStatus(billionContext);
  const { providers } = useGatewayProviders(billionContext);
  const switchedOn = countSwitchedOn(providers ?? []);
  const summary = switchedOn === 0
    ? t("setup.summary.none")
    : t(countKey(status?.phase === "ready" ? "setup.summary.compressing" : "setup.summary.direct", switchedOn), { count: switchedOn });
  return (
    <section className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs leading-relaxed text-muted-foreground" role="status">
        {status ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <StatusDot tone={phaseTone(status.phase)} working={isInTransition(status.phase)} />
            {t(`service.phase.${status.phase}`)}
          </span>
        ) : null}
        {providers ? <span>{summary}</span> : null}
      </p>
      <Button tone="primary" onClick={() => billionContext.openWorkspace()}>{t("setup.open")}</Button>
    </section>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { BillionContext } from "../../../billion-context";
import { UpstreamList } from "../../upstreams/components/upstream-list";
import { useServiceStatus } from "../hooks/use-service-status";
import { AttributionNotice } from "./attribution-notice";
import { ServiceCard } from "./service-card";

/** The ability page's settings surface: service state, the upstream list and the attribution. */
export function BillionContextSetupSlot({ billionContext }: { billionContext: BillionContext }): ReactElement {
  const { t } = useTranslation();
  const { status, busy, error, run } = useServiceStatus(billionContext);

  return (
    <section className="space-y-4" aria-live="polite">
      <ServiceCard
        status={status}
        busy={busy}
        onStart={() => void run("error.start", () => billionContext.startService())}
        onStop={() => void run("error.stop", () => billionContext.stopService())}
        onRestart={() => void run("error.restart", () => billionContext.restartService())}
        onOpenDashboard={() => void run("error.dashboard", () => billionContext.openDashboard())}
      />
      {error ? <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{t("service.actionFailed", { details: error })}</p> : null}
      <UpstreamList billionContext={billionContext} serviceReady={status?.phase === "ready"} />
      {status?.recentOutput ? (
        <details className="rounded-lg border border-border/40 bg-card/15 px-3 py-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">{t("service.diagnostics")}</summary>
          <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/60 p-2 font-mono text-[11px]">{status.recentOutput}</pre>
        </details>
      ) : null}
      <AttributionNotice onOpen={(url) => void billionContext.openLink(url)} />
    </section>
  );
}

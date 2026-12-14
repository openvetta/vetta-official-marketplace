import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { BillionContext } from "../../../billion-context";
import { Button } from "../../../shared/components/button";
import { useProxyActivity } from "../hooks/use-proxy-activity";
import { ActivityTotals } from "./activity-totals";
import { SessionRow } from "./session-row";

/** What the proxy has actually done: its totals, its most recent conversations, and the way to its own dashboard. */
export function ActivitySection({ billionContext, serviceReady }: { billionContext: BillionContext; serviceReady: boolean }): ReactElement {
  const { t } = useTranslation();
  const { activity, error } = useProxyActivity(billionContext, serviceReady);
  return (
    <section className="space-y-5" aria-label={t("activity.title")}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">{t("activity.title")}</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">{t("activity.subtitle")}</p>
        </div>
        {serviceReady ? (
          <Button onClick={() => void billionContext.openDashboard().catch((reason: unknown) => billionContext.reportError("error.dashboard", reason))}>
            {t("activity.openDashboard")}
          </Button>
        ) : null}
      </div>
      {serviceReady ? null : <p className="text-xs leading-relaxed text-muted-foreground">{t("activity.stopped")}</p>}
      {error ? <p className="text-xs leading-relaxed text-destructive" role="alert">{t("activity.loadFailed", { details: error })}</p> : null}
      {activity && activity.sessions === 0 ? <p className="text-xs leading-relaxed text-muted-foreground">{t("activity.empty")}</p> : null}
      {activity && activity.sessions > 0 ? (
        <>
          <ActivityTotals activity={activity} />
          <div>
            <h3 className="text-xs font-medium text-muted-foreground">{t("activity.recent")}</h3>
            <ul className="mt-1">
              {activity.recent.map((session) => <SessionRow key={session.id} session={session} />)}
            </ul>
          </div>
        </>
      ) : null}
    </section>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { Incident } from "../../../domain/incident-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { SectionHeading } from "../../../shared/components/section-heading";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatRelative } from "../../../shared/formatters/local-time";
import type { Tone } from "../../../shared/state/container-tone";

const toneFor = (incident: Incident): Tone => (incident.status === "open" ? "danger" : incident.status === "resolved" ? "ok" : "off");

export function IncidentList({ deck, incidents, loading = false }: { deck: ConsoleDeck; incidents: readonly Incident[]; loading?: boolean }): ReactElement {
  const { t, locale } = useTranslation();
  const now = Date.now();
  const sorted = [...incidents].sort((left, right) => {
    if (left.status === "open" && right.status !== "open") return -1;
    if (left.status !== "open" && right.status === "open") return 1;
    return (right.status === "open" ? right.lastSeenAt : right.closedAt ?? right.lastSeenAt) - (left.status === "open" ? left.lastSeenAt : left.closedAt ?? left.lastSeenAt);
  });
  const openCount = incidents.filter((incident) => incident.status === "open").length;

  return (
    <section>
      <SectionHeading title={t("agent.incidents.title")} count={openCount} />
      {sorted.length === 0 ? (
        loading ? (
          <p className="pt-3 text-[12px] text-muted-foreground">{t("agent.loading")}</p>
        ) : (
          <EmptyState icon="icon-[solar--check-circle-linear]" title={t("agent.incidents.emptyTitle")} detail={t("agent.incidents.emptyDetail")} />
        )
      ) : (
        <ul className="flex flex-col gap-0.5 pt-2">
          {sorted.map((incident) => {
            const diagnosis = incident.diagnosis;
            return (
              <li key={incident.id}>
                <button
                  type="button"
                  onClick={() => deck.open({ tab: "agent", incident: incident.id, section: "incidents" })}
                  className="group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <StatusDot tone={toneFor(incident)} label={t(`agent.incidents.status.${incident.status}`)} />
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className={`truncate text-[13px] font-medium ${incident.status === "open" ? "text-foreground" : "text-muted-foreground"}`}>
                      {incident.containerName}
                    </span>
                    <span className="shrink-0 text-[12px] text-muted-foreground">{t(`oncall.kind.${incident.kind}`)}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3 text-[11px] text-muted-foreground">
                    {diagnosis?.status === "running" ? <span className="text-sky-600 dark:text-sky-400">{t("agent.incidents.diagnosis.running")}</span> : null}
                    {diagnosis?.status === "failed" ? <span className="text-red-600 dark:text-red-400">{t("agent.incidents.diagnosis.failed")}</span> : null}
                    {incident.occurrences > 1 ? <span className="font-mono tabular-nums">×{incident.occurrences}</span> : null}
                    {incident.status !== "open" ? <span>{t(`agent.incidents.status.${incident.status}`)}</span> : null}
                    <span className="font-mono tabular-nums">{formatRelative(incident.lastSeenAt, locale, now)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

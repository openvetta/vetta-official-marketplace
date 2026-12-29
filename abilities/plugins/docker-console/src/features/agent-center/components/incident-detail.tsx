import { useTranslation } from "@vetta-org/plugin-sdk";
import { Markdown } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Spin } from "@vetta-org/ui";
import { type ReactElement, useEffect, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary } from "../../../domain/docker-types";
import type { Incident, IncidentDiagnosis } from "../../../domain/incident-types";
import type { OperationRecord } from "../../../domain/operation-gate";
import { CodeLine } from "../../../shared/components/code-line";
import { SectionHeading } from "../../../shared/components/section-heading";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatClock, formatRelative } from "../../../shared/formatters/local-time";
import { formatBytes } from "../../../shared/formatters/quantities";
import type { Tone } from "../../../shared/state/container-tone";

const operationTone = (record: OperationRecord): Tone => {
  switch (record.status) {
    case "waiting": return "warn";
    case "running": return "busy";
    case "succeeded": return "ok";
    case "failed": return "danger";
    default: return "off";
  }
};

function EvidenceBlock({ incident }: { incident: Incident }): ReactElement {
  const { t } = useTranslation();
  const { evidence } = incident;
  const memory = evidence.memoryBytes !== null && evidence.memoryLimitBytes
    ? `${formatBytes(evidence.memoryBytes)} / ${formatBytes(evidence.memoryLimitBytes)}`
    : evidence.memoryLimitBytes
      ? formatBytes(evidence.memoryLimitBytes)
      : t("agent.incidents.evidence.none");
  const cells: Array<{ label: string; value: string }> = [
    { label: t("agent.incidents.evidence.exitCode"), value: evidence.exitCode === null ? "—" : String(evidence.exitCode) },
    { label: t("agent.incidents.evidence.restarts"), value: String(evidence.restartCount) },
    { label: t("agent.incidents.evidence.memory"), value: memory }
  ];
  return (
    <div className="flex flex-col gap-3 pt-3">
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        {cells.map((cell) => (
          <div key={cell.label} className="flex flex-col gap-0.5">
            <span className="text-[11px] text-muted-foreground">{cell.label}</span>
            <span className="font-mono text-[13px] tabular-nums text-foreground">{cell.value}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[11px] text-muted-foreground">{t("agent.incidents.evidence.health")}</span>
        {evidence.healthOutput ? (
          <pre className="max-h-32 overflow-auto rounded-lg bg-foreground/[0.04] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground/80 [overflow-wrap:anywhere]">{evidence.healthOutput}</pre>
        ) : (
          <span className="text-[12px] text-muted-foreground">{t("agent.incidents.evidence.none")}</span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[11px] text-muted-foreground">{t("agent.incidents.evidence.logs")}</span>
        {evidence.logTail.length > 0 ? (
          <pre className="max-h-48 overflow-auto rounded-lg bg-foreground/[0.04] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground/80 [overflow-wrap:anywhere]">{evidence.logTail.join("\n")}</pre>
        ) : (
          <span className="text-[12px] text-muted-foreground">{t("agent.incidents.evidence.none")}</span>
        )}
      </div>
    </div>
  );
}

function DiagnosisBlock({ diagnosis }: { diagnosis: IncidentDiagnosis | null }): ReactElement {
  const { t, locale } = useTranslation();
  if (!diagnosis) {
    return <p className="pt-3 text-[12px] text-muted-foreground">{t("agent.incidents.diagnosis.none")}</p>;
  }
  const steps = diagnosis.steps.length > 0 ? (
    <div className="flex flex-col gap-1.5 pt-1">
      <span className="text-[11px] text-muted-foreground">{t("agent.incidents.diagnosis.steps")}</span>
      <ol className="ml-1 flex flex-col gap-1.5 border-l border-foreground/[0.08] pl-3">
        {diagnosis.steps.map((step, index) => (
          <li key={`${step.at}-${index}`} className="flex items-baseline gap-2">
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{formatClock(step.at, locale)}</span>
            <span className="min-w-0 text-[12px] leading-relaxed text-foreground/80">{step.summary}</span>
          </li>
        ))}
      </ol>
    </div>
  ) : null;
  const footer = diagnosis.status === "done" ? (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
      {diagnosis.modelKey ? <span>{t("agent.incidents.diagnosis.model")} {diagnosis.modelKey}</span> : null}
      <span>{t("agent.incidents.diagnosis.tokens", { count: diagnosis.tokens })}</span>
    </div>
  ) : null;
  return (
    <div className="flex flex-col gap-3 pt-3">
      {diagnosis.status === "running" ? (
        <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
          <Spin size="sm" className="text-muted-foreground" />
          <span>{t("agent.incidents.diagnosis.running")}</span>
        </div>
      ) : null}
      {diagnosis.status === "failed" ? (
        <div className="flex flex-col gap-1">
          <span className="text-[12px] font-medium text-red-600 dark:text-red-400">{t("agent.incidents.diagnosis.failed")}</span>
          <span className="text-[12px] leading-relaxed text-muted-foreground">{diagnosis.error ?? t("agent.incidents.diagnosis.interrupted")}</span>
        </div>
      ) : null}
      {diagnosis.status === "done" ? (
        <>
          {diagnosis.rootCause ? (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-muted-foreground">{t("agent.incidents.diagnosis.rootCause")}</span>
              <p className="text-[13px] leading-relaxed font-medium text-foreground">{diagnosis.rootCause}</p>
            </div>
          ) : null}
          {diagnosis.report ? (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-muted-foreground">{t("agent.incidents.diagnosis.report")}</span>
              <div className="text-[13px] leading-relaxed text-foreground/90">
                <Markdown text={diagnosis.report} />
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      {steps}
      {footer}
    </div>
  );
}

export function IncidentDetail({ deck, incident, records, containers }: {
  deck: ConsoleDeck;
  incident: Incident;
  records: readonly OperationRecord[];
  containers: readonly ContainerSummary[];
}): ReactElement {
  const { t, locale } = useTranslation();
  const [requested, setRequested] = useState(false);
  const diagnosis = incident.diagnosis;
  const running = diagnosis?.status === "running" || requested;

  useEffect(() => {
    if (diagnosis?.status === "running" || diagnosis?.startedAt) setRequested(false);
  }, [diagnosis?.status, diagnosis?.startedAt]);

  const diagnose = (): void => {
    setRequested(true);
    void deck.oncall.diagnose(incident.id).finally(() => setRequested(false));
  };

  const handOff = (): void => {
    const container = containers.find((item) => item.id === incident.containerId);
    const unknown = t("agent.incidents.handoffUnknown");
    const rootCause = diagnosis?.rootCause?.trim() || unknown;
    const report = (diagnosis?.report?.trim() || unknown).slice(0, 2_500);
    const prompt = t("agent.incidents.handoffPrompt", {
      container: incident.containerName,
      kind: t(`oncall.kind.${incident.kind}`),
      rootCause,
      report
    });
    void deck.handToAgent(prompt, container?.compose?.workingDir ?? null);
  };

  const ignoreContainer = (): void => {
    const ignored = deck.settings.current().oncallIgnored;
    if (!ignored.includes(incident.containerName)) {
      void deck.settings.update({ oncallIgnored: [...ignored, incident.containerName] });
    }
    if (incident.status === "open") deck.oncall.dismiss(incident.id);
  };

  const related = records.filter((record) =>
    record.actor.kind === "oncall" && record.actor.incidentId === incident.id || diagnosis?.operationIds.includes(record.id)
  );
  const statusTone: Tone = incident.status === "open" ? "danger" : incident.status === "resolved" ? "ok" : "off";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => deck.open({ tab: "agent", section: "incidents" })}
          className="flex w-fit items-center gap-1 rounded-md text-[12px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden="true" className="icon-[solar--arrow-left-linear] size-3.5" />
          {t("agent.incidents.back")}
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <StatusDot tone={statusTone} label={t(`agent.incidents.status.${incident.status}`)} />
            <h3 className="truncate text-[15px] font-medium text-foreground">{incident.containerName}</h3>
            <span className="text-[13px] text-muted-foreground">{t(`oncall.kind.${incident.kind}`)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={running} onClick={diagnose}>
              <span aria-hidden="true" className={`size-3.5 ${running ? "icon-[solar--refresh-linear] animate-spin" : "icon-[solar--stethoscope-linear]"}`} />
              {diagnosis ? t("agent.incidents.actions.rediagnose") : t("agent.incidents.actions.diagnose")}
            </Button>
            <Button variant="secondary" size="sm" onClick={handOff}>
              <span aria-hidden="true" className="icon-[solar--chat-round-code-linear] size-3.5" />
              {t("agent.incidents.actions.handoff")}
            </Button>
            {incident.status === "open" ? (
              <Button variant="ghost" size="sm" onClick={() => deck.oncall.dismiss(incident.id)}>
                <span aria-hidden="true" className="icon-[solar--eye-off-linear] size-3.5" />
                {t("agent.incidents.actions.dismiss")}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={ignoreContainer}>
              <span aria-hidden="true" className="icon-[solar--bell-off-linear] size-3.5" />
              {t("agent.incidents.actions.ignoreContainer")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span>{t(`agent.incidents.status.${incident.status}`)}</span>
          {incident.composeProject ? <span className="font-mono">{incident.composeProject}</span> : null}
          <span>{t("agent.incidents.opened", { time: formatRelative(incident.openedAt, locale) })}</span>
          {incident.occurrences > 1 ? <span className="font-mono tabular-nums">{t("agent.incidents.occurrences", { count: incident.occurrences })}</span> : null}
        </div>
      </div>

      <div>
        <SectionHeading title={t("agent.incidents.evidence.title")} />
        <EvidenceBlock incident={incident} />
      </div>

      <div>
        <SectionHeading title={t("agent.incidents.diagnosis.title")} />
        <DiagnosisBlock diagnosis={diagnosis} />
      </div>

      {related.length > 0 ? (
        <div>
          <SectionHeading title={t("agent.incidents.diagnosis.operations")} count={related.length} />
          <ul className="flex flex-col gap-2 pt-3">
            {related.map((record) => (
              <li key={record.id} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <StatusDot tone={operationTone(record)} label={t(`agent.opStatus.${record.status}`)} />
                  <span className="text-[12px] text-muted-foreground">{t(`agent.opStatus.${record.status}`)}</span>
                  {record.status === "waiting" ? (
                    <Button variant="ghost" size="xs" className="ml-auto" onClick={() => deck.open({ tab: "agent", operation: record.id, section: "pending" })}>
                      {t("agent.incidents.diagnosis.openApproval")}
                    </Button>
                  ) : null}
                </div>
                <CodeLine text={record.command} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

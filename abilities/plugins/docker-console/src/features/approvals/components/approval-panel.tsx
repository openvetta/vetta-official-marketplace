import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { OperationRecord } from "../../../domain/operation-gate";
import { REDACTED, redactText } from "../../../domain/redaction";
import { CodeLine } from "../../../shared/components/code-line";
import { StatusDot } from "../../../shared/components/status-dot";
import { formatDateTime } from "../../../shared/formatters/local-time";
import { TONE_TEXT, type Tone } from "../../../shared/state/container-tone";
import { useObservable } from "../../../shared/state/observable";
import { describeOperation, runsComposeFile } from "../services/operation-wording";

const STATUS_TONE: Record<OperationRecord["status"], Tone> = {
  waiting: "warn",
  running: "busy",
  succeeded: "ok",
  failed: "danger",
  declined: "off",
  expired: "off",
  refused: "warn"
};

function riskClass(record: OperationRecord): string {
  if (record.risk === "destructive") return "text-red-600 dark:text-red-400";
  if (record.risk === "open-ended") return "text-amber-600 dark:text-amber-400";
  return "text-muted-foreground";
}

/** One operation from request to outcome: what the agent wants, why, the command, and the decision. */
export function ApprovalPanel({ deck, operationId }: { deck: ConsoleDeck; operationId: string }): ReactElement {
  const { t, locale } = useTranslation();
  const records = useObservable(deck.gate.records);
  const [rememberFor, setRememberFor] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const record = records.find((candidate) => candidate.id === operationId);
  // A revealed command belongs to one waiting request only: switching records or leaving waiting forgets it.
  const revealKey = record && record.status === "waiting" && record.command.includes(REDACTED) ? record.id : null;
  useEffect(() => {
    setShowOriginal(false);
  }, [revealKey]);
  if (!record) return <p className="text-[12px] text-muted-foreground">{t("approval.missing")}</p>;

  const wording = describeOperation(record);
  const actor = t(`approval.actor.${record.actor.kind}`);
  const action = t(wording.key, wording.params);
  const remember = rememberFor === record.id;
  const waiting = record.status === "waiting";
  // The gate keeps the unredacted command in memory only while the request waits, and never saves it.
  const original = revealKey === null ? null : deck.gate.originalCommand(record.id);
  const canReveal = original !== null;
  const revealed = showOriginal && original !== null ? original : null;
  const output = redactText(record.output.trim());
  const showOutput = output.length > 0 && (record.status === "running" || record.status === "succeeded" || record.status === "failed");
  const tone = STATUS_TONE[record.status];
  const rememberLabel = record.kind === "exec"
    ? t("approval.remember.exec", { target: record.target })
    : runsComposeFile(record)
      ? t("approval.remember.compose", { target: record.target })
      : t("approval.remember.action", { target: record.target });

  return (
    <div className="flex min-w-0 flex-col gap-3 text-[12.5px]">
      <div className="flex items-start gap-2">
        <span className="mt-1.5">
          <StatusDot tone={tone} label={t(`approval.status.${record.status}`)} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-snug text-foreground">{t("approval.request", { actor, action })}</p>
          {record.reason ? (
            <p className="mt-1 leading-relaxed text-muted-foreground">
              <span>{t("approval.reason")}</span>
              <span className="mx-1.5 text-muted-foreground/40">·</span>
              <span className="text-foreground/80">{record.reason}</span>
            </p>
          ) : null}
        </div>
        <span className={`shrink-0 pt-0.5 text-[11px] font-medium ${TONE_TEXT[tone]}`}>{t(`approval.status.${record.status}`)}</span>
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-[11px] text-muted-foreground">{t("approval.command")}</p>
        <CodeLine text={revealed ?? record.command} />
        {record.command.includes(REDACTED) ? (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {revealed === null ? t("approval.command.redacted") : t("approval.command.originalShown")}
            </p>
            {canReveal ? (
              <Button size="xs" variant="link" className="h-auto p-0 text-[11px]" onClick={() => setShowOriginal(!showOriginal)}>
                {revealed === null ? t("approval.command.showOriginal") : t("approval.command.hideOriginal")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <p className={`text-[12px] leading-relaxed ${riskClass(record)}`}>
        <span className="font-medium">{t(`approval.risk.${record.risk}`)}</span>
        <span className="mx-1.5 opacity-40">·</span>
        <span className={record.risk === "routine" || record.risk === "change" ? "text-muted-foreground" : undefined}>{t(`approval.risk.${record.risk}.detail`)}</span>
      </p>

      {waiting ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button size="sm" variant={record.risk === "destructive" ? "destructive" : "primary"} onClick={() => deck.gate.approve(record.id, remember)}>
            {t("approval.approve")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => deck.gate.decline(record.id)}>
            {t("approval.decline")}
          </Button>
          {deck.gate.canRemember(record) ? (
            <label className="flex cursor-pointer select-none items-center gap-1.5 pl-1 text-[12px] text-muted-foreground">
              <input
                type="checkbox"
                className="size-3.5 accent-primary"
                checked={remember}
                onChange={(event) => setRememberFor(event.target.checked ? record.id : null)}
              />
              {rememberLabel}
            </label>
          ) : null}
        </div>
      ) : null}

      {record.status === "declined" ? <p className="text-[12px] leading-relaxed text-muted-foreground">{t("approval.detail.declined")}</p> : null}
      {record.status === "expired" ? <p className="text-[12px] leading-relaxed text-muted-foreground">{t("approval.detail.expired")}</p> : null}
      {record.status === "refused" ? (
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          {record.refusal === "protected" ? t("approval.detail.protected") : t("approval.detail.observeOnly")}
        </p>
      ) : null}

      {showOutput ? (
        <div className="flex flex-col gap-1">
          <p className="text-[11px] text-muted-foreground">{t("approval.output")}</p>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-foreground/[0.05] px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">
            {output}
          </pre>
        </div>
      ) : null}

      <p className="font-mono text-[10.5px] tabular-nums text-muted-foreground/60">{formatDateTime(record.requestedAt, locale)}</p>
    </div>
  );
}

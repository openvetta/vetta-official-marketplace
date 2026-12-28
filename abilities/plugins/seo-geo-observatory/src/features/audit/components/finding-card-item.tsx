import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, cn } from "@vetta-org/ui";
import type { AuditFinding } from "../../../domain/observatory-types";
import { StatusDot, type Tone } from "../../../shared/components/status-dot";

export interface FindingCardItemProps {
  finding: AuditFinding;
  isLast?: boolean;
  onFixWithAgent: (finding: AuditFinding) => void;
}

function statusTone(status: AuditFinding["status"]): Tone {
  if (status === "pass") return "success";
  if (status === "fail") return "danger";
  if (status === "warn") return "warn";
  return "neutral";
}

export function FindingCardItem({ finding, isLast = false, onFixWithAgent }: FindingCardItemProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(finding.status === "fail" && finding.severity === "blocker");
  const isActionable = finding.status === "fail" || finding.status === "warn";

  return (
    <div
      className={cn(
        "relative px-4 py-3.5 transition-colors",
        !isLast && "after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-border/60 dark:after:bg-border",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="min-w-0 flex-1 text-left space-y-0.5 group"
        >
          <div className="flex flex-wrap items-center gap-2">
            <StatusDot label={finding.severity.toUpperCase()} tone={statusTone(finding.status)} className="text-[11px]" />
            <span className="text-[13px] font-medium text-foreground group-hover:text-primary transition-colors">
              {finding.title}
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground font-mono">
            {finding.domain.toUpperCase()} · {finding.checkId} · {finding.confidence}
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button type="button" variant="ghost" size="xs" onClick={() => setExpanded((prev) => !prev)}>
            {t("audit.evidence")}
          </Button>
          {isActionable ? (
            <Button type="button" variant="field" size="xs" onClick={() => onFixWithAgent(finding)}>
              {t("audit.fixWithAgent")}
            </Button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <div className="mt-3 rounded-xl bg-muted/50 px-3.5 py-3 text-[12px] space-y-2">
          <p className="text-foreground/90 leading-relaxed">{finding.fixSummary}</p>
          <p className="text-[11px] text-muted-foreground">
            <span className="font-medium text-foreground">{t("audit.verifyRule")}: </span>
            {finding.verifyCriterion}
          </p>
          <div className="text-[11px] font-mono text-muted-foreground break-all space-y-0.5 pt-1">
            <div>URL: {finding.evidence.url}</div>
            {finding.evidence.statusCode !== undefined ? <div>HTTP: {finding.evidence.statusCode}</div> : null}
            {finding.evidence.header ? <div>Header: {finding.evidence.header}</div> : null}
            {finding.evidence.selector ? <div>Selector: {finding.evidence.selector}</div> : null}
            {finding.evidence.snippet ? <div>Observed: {finding.evidence.snippet}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

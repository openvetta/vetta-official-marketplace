import { cn } from "@vetta-org/ui";
import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { CapabilityLimitation } from "../../../../service/src/contract";
import { limitationCopy } from "../../../shared/i18n/limitation-copy";

export const SLOW_QUERY_LIMITATION_CODES = [
  "pg_stat_statements_missing",
  "pg_stat_statements_not_preloaded",
  "performance_schema_disabled",
  "performance_schema_unavailable",
  "slow_queries_unavailable",
  "query_result_truncated",
  "process_privilege_missing",
] as const;

export const CAPACITY_LIMITATION_CODES = [
  "database_size_restricted",
  "query_result_truncated",
  "unsupported_engine",
] as const;

export const BLOCKING_LIMITATION_CODES = [
  "performance_schema_disabled",
  "performance_schema_unavailable",
  "process_privilege_missing",
  "pg_session_details_restricted",
  "session_tx_details_unavailable",
  "query_result_truncated",
] as const;

export const REPLICATION_LIMITATION_CODES = [
  "replication_status_denied",
  "unsupported_engine",
] as const;

interface LimitationNotesProps {
  limitations: readonly CapabilityLimitation[];
  codes?: readonly string[];
  className?: string;
  /** Detail cards stay compact; the overview limitations panel carries the full advice. */
  showAdvice?: boolean;
}

/** Contextual explanation of limitations, never styled as a warning or an error. */
export function LimitationNotes({
  limitations,
  codes,
  className,
  showAdvice = true,
}: LimitationNotesProps): ReactElement | null {
  const { t } = useTranslation();
  const list = limitations.filter((item) => !codes || codes.includes(item.code));
  if (list.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-2 rounded-xl bg-foreground/[0.035] px-3.5 py-3", className)}>
      {list.map((item) => {
        const copy = limitationCopy(item.code, t);
        return (
          <div key={item.code} className="flex items-start gap-2">
            <span
              aria-hidden="true"
              className="icon-[solar--info-circle-linear] mt-[2px] size-3.5 shrink-0 text-muted-foreground"
            />
            <p className="min-w-0 text-[11px] leading-relaxed text-muted-foreground">
              <span className="font-medium text-foreground/85">{copy.title} </span>
              {copy.impact} {showAdvice ? copy.advice : null}
            </p>
          </div>
        );
      })}
    </div>
  );
}

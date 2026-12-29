import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  BlockingResponse,
  CapabilityLimitation,
  ConnectionSummary,
  ServiceFailure,
} from "../../../../service/src/contract";
import {
  formatDateTime,
  formatSeconds,
} from "../../../shared/formatters/metric-formatters";
import { failureText } from "../../../shared/i18n/failure-copy";
import { SectionPanel } from "../../../shared/components/section-panel";
import { BLOCKING_LIMITATION_CODES, LimitationNotes } from "./limitation-notes";

interface BlockingPanelProps {
  connection: ConnectionSummary;
  data: BlockingResponse | null;
  loading: boolean;
  error: ServiceFailure | null;
  limitations: readonly CapabilityLimitation[];
}

export function BlockingPanel({
  connection,
  data,
  loading,
  error,
  limitations,
}: BlockingPanelProps): ReactElement {
  const { t, locale } = useTranslation();
  const relevantLimitations = limitations.filter((item) =>
    (BLOCKING_LIMITATION_CODES as readonly string[]).includes(item.code),
  );
  const entries = data?.entries ?? [];

  return (
    <SectionPanel title={t("details.blocking.title")}>
      <div className="flex flex-col gap-3">
        {relevantLimitations.length > 0 ? (
          <LimitationNotes limitations={relevantLimitations} />
        ) : null}
        {loading && !data ? (
          <p className="text-[12px] text-muted-foreground">{t("common.loading")}</p>
        ) : error && !data ? (
          <p className="text-[12px] text-muted-foreground">{failureText(error.code, t)}</p>
        ) : data?.capturedAt == null ? (
          relevantLimitations.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">{t("details.blocking.notCaptured")}</p>
          ) : null
        ) : entries.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("details.blocking.none")}</p>
        ) : (
          <>
            <p className="text-[11px] text-muted-foreground">
              {t("details.blocking.capturedAt", {
                time: formatDateTime(data.capturedAt ?? Date.now(), locale),
              })}
            </p>
            <ul className="flex flex-col gap-2">
              {entries.map((entry, index) => (
                <li
                  key={`${entry.waitingSessionId ?? "unknown"}-${index}`}
                  className="rounded-xl bg-foreground/[0.03] px-3.5 py-3"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                    {entry.blockingSessionIds.map((id) => (
                      <span
                        key={id}
                        className="rounded-md bg-foreground/[0.07] px-1.5 py-0.5 font-mono text-[11px] text-foreground/85"
                      >
                        {id}
                      </span>
                    ))}
                    <span
                      aria-hidden="true"
                      className="icon-[solar--alt-arrow-right-linear] size-3.5 text-muted-foreground"
                    />
                    <span className="rounded-md bg-foreground/[0.09] px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      {entry.waitingSessionId ?? "—"}
                    </span>
                    <span className="text-muted-foreground">{t("details.blocking.waiting")}</span>
                  </div>
                  <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    <span>
                      {t("details.blocking.waitTime", {
                        value: formatSeconds(entry.waitSec, locale),
                      })}
                    </span>
                    <span>
                      {t("details.blocking.blockerTx", {
                        value: formatSeconds(entry.blockingTxSec, locale),
                      })}
                    </span>
                    {entry.database || entry.table ? (
                      <span>
                        {t("details.blocking.onTable", {
                          table: [entry.database, entry.table].filter(Boolean).join("."),
                        })}
                      </span>
                    ) : null}
                  </p>
                </li>
              ))}
            </ul>
            {connection.engine === "mysql" || connection.engine === "mariadb" ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground/80">
                {t("details.blocking.mysqlNote")}
              </p>
            ) : null}
          </>
        )}
      </div>
    </SectionPanel>
  );
}

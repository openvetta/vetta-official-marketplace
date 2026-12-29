import { useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type ReactElement } from "react";
import type {
  CapabilityLimitation,
  ConnectionSummary,
  ServiceFailure,
  SlowQueriesResponse,
} from "../../../../service/src/contract";
import {
  formatDateTime,
  formatInteger,
  formatMs,
} from "../../../shared/formatters/metric-formatters";
import { failureText } from "../../../shared/i18n/failure-copy";
import { SectionPanel } from "../../../shared/components/section-panel";
import { LimitationNotes, SLOW_QUERY_LIMITATION_CODES } from "./limitation-notes";
import {
  sortSlowQueries,
  type SlowQuerySortKey,
  type SortDirection,
} from "./slow-query-sort";

interface SlowQueriesPanelProps {
  connection: ConnectionSummary;
  data: SlowQueriesResponse | null;
  loading: boolean;
  error: ServiceFailure | null;
  limitations: readonly CapabilityLimitation[];
}

interface SortColumn {
  key: SlowQuerySortKey;
  labelKey: string;
  numeric: boolean;
}

const COLUMNS: SortColumn[] = [
  { key: "template", labelKey: "details.slowQueries.template", numeric: false },
  { key: "database", labelKey: "details.slowQueries.database", numeric: false },
  { key: "totalMs", labelKey: "details.slowQueries.total", numeric: true },
  { key: "meanMs", labelKey: "details.slowQueries.mean", numeric: true },
  { key: "maxMs", labelKey: "details.slowQueries.max", numeric: true },
  { key: "calls", labelKey: "details.slowQueries.calls", numeric: true },
  { key: "rowsExamined", labelKey: "details.slowQueries.rowsExamined", numeric: true },
  { key: "noIndexUsed", labelKey: "details.slowQueries.noIndex", numeric: true },
];

export function SlowQueriesPanel({
  connection,
  data,
  loading,
  error,
  limitations,
}: SlowQueriesPanelProps): ReactElement {
  const { t, locale } = useTranslation();
  const [sort, setSort] = useState<{ key: SlowQuerySortKey; direction: SortDirection }>({
    key: "totalMs",
    direction: "desc",
  });
  const relevantLimitations = limitations.filter((item) =>
    (SLOW_QUERY_LIMITATION_CODES as readonly string[]).includes(item.code),
  );
  const entries = data?.entries ?? [];
  const sorted = sortSlowQueries(entries, sort.key, sort.direction);

  const toggleSort = (column: SortColumn): void => {
    setSort((current) =>
      current.key === column.key
        ? { key: column.key, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key: column.key, direction: column.numeric ? "desc" : "asc" },
    );
  };

  const cellValue = (key: SlowQuerySortKey, entry: (typeof entries)[number]): string => {
    switch (key) {
      case "template":
        return entry.template;
      case "database":
        return entry.database ?? "—";
      case "totalMs":
        return formatMs(entry.totalMs, locale);
      case "meanMs":
        return formatMs(entry.meanMs, locale);
      case "maxMs":
        return formatMs(entry.maxMs, locale);
      case "calls":
        return formatInteger(entry.calls, locale);
      case "rowsExamined":
        return formatInteger(entry.rowsExamined, locale);
      case "noIndexUsed":
        return formatInteger(entry.noIndexUsed, locale);
    }
  };

  return (
    <SectionPanel title={t("details.slowQueries.title")} description={t("details.slowQueries.description")}>
      <div className="flex flex-col gap-3">
        {relevantLimitations.length > 0 ? (
          <LimitationNotes limitations={relevantLimitations} />
        ) : null}
        {relevantLimitations.length > 0 && data?.capturedAt != null && entries.length > 0 ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t("details.slowQueries.stale", {
              time: formatDateTime(data.capturedAt, locale),
            })}
          </p>
        ) : null}
        {loading && !data ? (
          <p className="text-[12px] text-muted-foreground">{t("common.loading")}</p>
        ) : error && !data ? (
          <p className="text-[12px] text-muted-foreground">{failureText(error.code, t)}</p>
        ) : data?.capturedAt == null ? (
          relevantLimitations.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">{t("details.slowQueries.notCaptured")}</p>
          ) : null
        ) : entries.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("details.slowQueries.empty")}</p>
        ) : (
          <>
            <p className="text-[11px] text-muted-foreground">
              {t("details.slowQueries.capturedAt", {
                time: formatDateTime(data.capturedAt, locale),
              })}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="text-[11px] text-muted-foreground">
                    {COLUMNS.map((column) => {
                      const active = sort.key === column.key;
                      const ariaSort = active
                        ? sort.direction === "asc"
                          ? "ascending"
                          : "descending"
                        : "none";
                      return (
                        <th
                          key={column.key}
                          scope="col"
                          aria-sort={ariaSort}
                          className="whitespace-nowrap py-1.5 pr-4 font-medium"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(column)}
                            className="inline-flex items-center gap-1 rounded-md text-[11px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {t(column.labelKey)}
                            <span
                              aria-hidden="true"
                              className={`size-3 ${
                                active
                                  ? sort.direction === "asc"
                                    ? "icon-[solar--arrow-up-linear]"
                                    : "icon-[solar--arrow-down-linear]"
                                  : "icon-[solar--sort-vertical-linear] opacity-50"
                              }`}
                            />
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((entry, index) => (
                    <tr
                      key={`${entry.queryId ?? entry.template}-${index}`}
                      className="align-top transition-colors hover:bg-foreground/[0.025]"
                    >
                      {COLUMNS.map((column) => (
                        <td
                          key={column.key}
                          className={
                            column.key === "template"
                              ? "max-w-[22rem] py-2 pr-4"
                              : "whitespace-nowrap py-2 pr-4 tabular-nums text-foreground/80"
                          }
                        >
                          {column.key === "template" ? (
                            <span className="block whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground/85">
                              {entry.template}
                            </span>
                          ) : (
                            cellValue(column.key, entry)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {connection.engine === "mysql" || connection.engine === "mariadb" ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground/80">
                {t("details.slowQueries.mysqlNote")}
              </p>
            ) : null}
          </>
        )}
      </div>
    </SectionPanel>
  );
}

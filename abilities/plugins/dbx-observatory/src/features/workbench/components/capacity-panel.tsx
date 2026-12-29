import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  CapabilityLimitation,
  CapacityResponse,
  ConnectionSummary,
  ServiceFailure,
  TableCapacityEntry,
} from "../../../../service/src/contract";
import {
  EMPTY_VALUE,
  formatBytes,
  formatDateTime,
  formatInteger,
  formatRatioPercent,
} from "../../../shared/formatters/metric-formatters";
import { failureText } from "../../../shared/i18n/failure-copy";
import { SectionPanel } from "../../../shared/components/section-panel";
import { CAPACITY_LIMITATION_CODES, LimitationNotes } from "./limitation-notes";

interface CapacityPanelProps {
  connection: ConnectionSummary;
  data: CapacityResponse | null;
  loading: boolean;
  error: ServiceFailure | null;
  selectedDatabase: string | null;
  tableCapacity: CapacityResponse | null;
  tablesLoading: boolean;
  tablesError: ServiceFailure | null;
  selectDatabase: (database: string) => void;
  limitations: readonly CapabilityLimitation[];
}

function sortTables(tables: readonly TableCapacityEntry[]): TableCapacityEntry[] {
  return [...tables].sort((left, right) => {
    if (left.totalBytes === null && right.totalBytes === null) return left.table.localeCompare(right.table);
    if (left.totalBytes === null) return 1;
    if (right.totalBytes === null) return -1;
    return right.totalBytes - left.totalBytes;
  });
}

export function CapacityPanel({
  connection,
  data,
  loading,
  error,
  selectedDatabase,
  tableCapacity,
  tablesLoading,
  tablesError,
  selectDatabase,
  limitations,
}: CapacityPanelProps): ReactElement {
  const { t, locale } = useTranslation();
  const isPostgres = connection.engine === "postgres";
  const approx = connection.engine === "mysql" || connection.engine === "mariadb";
  const relevantLimitations = limitations.filter((item) =>
    (CAPACITY_LIMITATION_CODES as readonly string[]).includes(item.code),
  );
  const tables = sortTables(
    isPostgres ? tableCapacity?.tables ?? [] : data?.tables ?? [],
  );
  const sizeLabel = (bytes: number | null): string => {
    const text = formatBytes(bytes, locale);
    return approx && text !== EMPTY_VALUE ? t("details.capacity.approxValue", { value: text }) : text;
  };
  const totalDisplay = sizeLabel(data?.totalSizeBytes ?? null);

  return (
    <SectionPanel title={t("details.capacity.title")} description={t("details.capacity.description")}>
      <div className="flex flex-col gap-4">
        {relevantLimitations.length > 0 ? (
          <LimitationNotes limitations={relevantLimitations} />
        ) : null}
        {loading && !data ? (
          <p className="text-[12px] text-muted-foreground">{t("common.loading")}</p>
        ) : error && !data ? (
          <p className="text-[12px] text-muted-foreground">{failureText(error.code, t)}</p>
        ) : data?.capturedAt == null ? (
          relevantLimitations.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">{t("details.capacity.notCaptured")}</p>
          ) : null
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="text-[11px] text-muted-foreground">{t("details.capacity.total")}</p>
                <p className="mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums text-foreground">
                  {totalDisplay}
                </p>
              </div>
              {data.capturedAt ? (
                <p className="text-[11px] text-muted-foreground">
                  {t("details.capacity.capturedAt", {
                    time: formatDateTime(data.capturedAt, locale),
                  })}
                </p>
              ) : null}
            </div>
            {approx ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground/80">
                {t("details.capacity.approxNote")}
              </p>
            ) : null}

            <div>
              <h4 className="text-[11px] font-medium text-muted-foreground">
                {t("details.capacity.databases")}
              </h4>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {data.databases.map((entry) => {
                  const content = (
                    <>
                      <span className="truncate">{entry.database}</span>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                        {sizeLabel(entry.sizeBytes)}
                      </span>
                    </>
                  );
                  if (!isPostgres) {
                    return (
                      <li
                        key={entry.database}
                        className="flex items-center gap-2 rounded-lg bg-foreground/[0.03] px-2.5 py-1.5 text-[12px] text-foreground/80"
                      >
                        {content}
                      </li>
                    );
                  }
                  const selected = selectedDatabase === entry.database;
                  return (
                    <li key={entry.database}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => selectDatabase(entry.database)}
                        className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
                          selected
                            ? "bg-foreground/[0.09] text-foreground"
                            : "bg-foreground/[0.03] text-foreground/80 hover:bg-foreground/[0.06]"
                        }`}
                      >
                        {content}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {isPostgres ? (
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                  {selectedDatabase
                    ? t("details.capacity.tablesFor", { database: selectedDatabase })
                    : t("details.capacity.chooseDatabase")}
                </p>
              ) : null}
            </div>

            {isPostgres && !selectedDatabase ? null : (
            <div>
              <h4 className="text-[11px] font-medium text-muted-foreground">
                {t("details.capacity.tables")}
              </h4>
              {tablesLoading ? (
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {t("details.capacity.loadingTables")}
                </p>
              ) : tablesError ? (
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {failureText(tablesError.code, t)}
                </p>
              ) : tables.length === 0 ? (
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {t("details.capacity.noTables")}
                </p>
              ) : (
                <ul className="mt-2 flex flex-col gap-1">
                  {tables.map((entry, index) => (
                    <li
                      key={`${entry.database ?? ""}-${entry.schema ?? ""}-${entry.table}`}
                      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors hover:bg-foreground/[0.03]"
                    >
                      <span className="min-w-0 flex-1 truncate text-foreground/85">
                        {entry.schema && entry.schema !== entry.table ? `${entry.schema}.` : ""}
                        {entry.table}
                        {index === 0 ? (
                          <span className="ml-2 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {t("details.capacity.largest")}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-muted-foreground">
                        <span>{sizeLabel(entry.totalBytes)}</span>
                        {entry.estimatedRows !== null ? (
                          <span>
                            {t("details.capacity.rowsValue", {
                              count: formatInteger(entry.estimatedRows, locale),
                            })}
                          </span>
                        ) : null}
                        {isPostgres && entry.deadTuples !== null ? (
                          <span>
                            {t("details.capacity.deadTuplesValue", {
                              count: formatInteger(entry.deadTuples, locale),
                              ratio: formatRatioPercent(entry.deadTupleRatio, locale, 2),
                            })}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            )}
          </>
        )}
      </div>
    </SectionPanel>
  );
}

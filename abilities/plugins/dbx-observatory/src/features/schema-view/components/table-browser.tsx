import { useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type ReactElement } from "react";
import type { ServiceFailure, TableDetail, TableSummary } from "../../../../service/src/contract";
import { toFailure } from "../../../domain/dbx-client";
import { FailureNote } from "../../../shared/components/failure-note";
import { TableStructure } from "./table-structure";

interface TableBrowserProps {
  tables: readonly TableSummary[];
  /** Reads one table's columns when the user opens it. */
  describe: (table: string) => Promise<TableDetail | null>;
}

export function TableBrowser({ tables, describe }: TableBrowserProps): ReactElement {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, TableDetail>>({});
  const [error, setError] = useState<ServiceFailure | null>(null);
  const needle = filter.trim().toLowerCase();
  const shown = tables.filter(({ name, comment }) => `${name} ${comment ?? ""}`.toLowerCase().includes(needle));

  const toggle = (name: string): void => {
    setError(null);
    if (open === name) {
      setOpen(null);
      return;
    }
    setOpen(name);
    if (details[name]) return;
    describe(name).then(
      (detail) => detail && setDetails((current) => ({ ...current, [name]: detail })),
      (cause: unknown) => setError(toFailure(cause)),
    );
  };

  return (
    <div className="px-3 pb-3">
      {tables.length > 12 ? (
        <input
          type="text"
          aria-label={t("schema.filter")}
          placeholder={t("schema.filter")}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="mb-2 h-7 w-full rounded-lg bg-foreground/[0.05] px-2.5 text-[12px] outline-none placeholder:text-muted-foreground focus:bg-foreground/[0.08]"
        />
      ) : null}
      <ul className="flex max-h-56 flex-wrap gap-1.5 overflow-auto">
        {shown.map(({ name, type, comment }) => (
          <li key={name}>
            <button
              type="button"
              aria-expanded={open === name}
              title={comment ?? name}
              onClick={() => toggle(name)}
              className={`flex h-7 max-w-72 items-center gap-1.5 rounded-lg px-2.5 font-mono text-[12px] transition-colors ${
                open === name ? "bg-primary text-primary-foreground" : "bg-foreground/[0.05] hover:bg-foreground/[0.1]"
              }`}
            >
              <span aria-hidden="true" className={`size-3.5 shrink-0 opacity-60 ${/view/iu.test(type) ? "icon-[solar--eye-linear]" : "icon-[solar--database-linear]"}`} />
              <span className="truncate">{name}</span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 ? <p className="px-1 py-2 text-[12px] text-muted-foreground">{t("schema.empty")}</p> : null}
      {error ? <div className="-mx-3 -mb-3 pt-3"><FailureNote error={error} /></div> : null}
      {open && details[open] ? <div className="dbx-row-in pt-3"><TableStructure table={details[open]} /></div> : null}
      {open && !details[open] && !error ? <p className="px-1 pt-3 text-[12px] text-muted-foreground">{t("schema.loading")}</p> : null}
    </div>
  );
}

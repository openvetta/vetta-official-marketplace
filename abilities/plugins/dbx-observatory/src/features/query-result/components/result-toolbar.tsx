import { useTranslation } from "@vetta-org/plugin-sdk";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ResultColumn } from "../../../../service/src/contract";
import type { ResultTab, TableView } from "../hooks/use-table-view";
import type { ExportFormat } from "../services/export-rows";

interface ResultToolbarProps {
  columns: readonly ResultColumn[];
  view: TableView;
  tabs: readonly ResultTab[];
  onView: (patch: Partial<TableView>) => void;
  onCopy: (format: ExportFormat) => void;
  onDownload: () => void;
}

export function ResultToolbar({ columns, view, tabs, onView, onCopy, onDownload }: ResultToolbarProps): ReactElement {
  const { t } = useTranslation();
  const data = view.tab === "table" || view.tab === "chart";
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
      <div role="tablist" className="flex rounded-lg bg-foreground/[0.05] p-0.5">
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={view.tab === tab}
            onClick={() => onView({ tab })}
            className={`h-6 rounded-md px-2.5 text-[12px] transition-colors ${
              view.tab === tab ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t(`tab.${tab}`)}
          </button>
        ))}
      </div>
      <span className="flex-1" />
      {data ? (
        <label className="flex h-7 w-40 items-center gap-1.5 rounded-lg bg-foreground/[0.05] px-2 focus-within:bg-foreground/[0.08]">
          <span aria-hidden="true" className="icon-[solar--magnifer-linear] size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            aria-label={t("table.filter")}
            placeholder={t("table.filter")}
            value={view.filter}
            onChange={(event) => onView({ filter: event.target.value })}
            className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-muted-foreground"
          />
        </label>
      ) : null}
      {view.tab === "table" ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("table.columns")} title={t("table.columns")}>
                <span aria-hidden="true" className="icon-[solar--eye-linear] size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {view.order.map((index) => (
                <DropdownMenuCheckboxItem
                  key={index}
                  checked={!view.hidden.includes(index)}
                  // The last visible column stays, or there would be nothing left to click.
                  disabled={!view.hidden.includes(index) && view.hidden.length === columns.length - 1}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    onView({ hidden: checked ? view.hidden.filter((item) => item !== index) : [...view.hidden, index] })
                  }
                >
                  {columns[index]!.name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-pressed={view.expanded}
            aria-label={t(view.expanded ? "table.collapse" : "table.expand")}
            title={t(view.expanded ? "table.collapse" : "table.expand")}
            onClick={() => onView({ expanded: !view.expanded })}
          >
            <span
              aria-hidden="true"
              className={`size-4 ${view.expanded ? "icon-[solar--minimize-square-minimalistic-linear]" : "icon-[solar--maximize-square-minimalistic-linear]"}`}
            />
          </Button>
        </>
      ) : null}
      {data ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("export.title")} title={t("export.title")}>
              <span aria-hidden="true" className="icon-[solar--export-linear] size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(["csv", "json", "markdown"] as const).map((format) => (
              <DropdownMenuItem key={format} onSelect={() => onCopy(format)}>{t(`export.${format}`)}</DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={onDownload}>{t("export.download")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

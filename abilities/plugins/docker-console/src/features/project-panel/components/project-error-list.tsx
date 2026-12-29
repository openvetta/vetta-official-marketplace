import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { formatLogTime } from "../../containers/services/log-lines";
import type { ProjectErrorLine } from "../hooks/use-project-errors";

export function ProjectErrorList({ status, lines, onOpen }: {
  status: "loading" | "ready";
  lines: readonly ProjectErrorLine[];
  onOpen: (containerName: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  if (status === "loading" && lines.length === 0) {
    return <p className="px-4 py-3 text-[11.5px] text-muted-foreground">{t("projectPanel.errorsLoading")}</p>;
  }
  if (lines.length === 0) {
    return <p className="px-4 py-3 text-[11.5px] text-muted-foreground">{t("projectPanel.noErrors")}</p>;
  }
  return (
    <div className="flex flex-col gap-0.5 px-2 py-1.5">
      {lines.map((line) => (
        <button
          key={line.key}
          type="button"
          onClick={() => onOpen(line.containerName)}
          className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="shrink-0 font-mono tabular-nums">{formatLogTime(line.timestamp)}</span>
            <span className="truncate">{line.containerName}</span>
          </span>
          <span className="line-clamp-2 font-mono text-[11px] leading-relaxed text-red-600 dark:text-red-400">{line.text}</span>
        </button>
      ))}
    </div>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, Input, INPUT_FILL_CLASS } from "@vetta-org/ui";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { useContainerLogs } from "../hooks/use-container-logs";
import { filterLogLines, type LevelFilter } from "../services/log-lines";
import { ContainerLogLine } from "./container-log-line";

const LEVELS: LevelFilter[] = ["all", "error", "warn", "info", "debug"];

export function ContainerLogsSection({ deck, container }: { deck: ConsoleDeck; container: ContainerSummary }): ReactElement {
  const { t } = useTranslation();
  const { lines, paused, setPaused, status, error, retry } = useContainerLogs(deck, container.id);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [follow, setFollow] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => filterLogLines(lines, level, query), [lines, level, query]);

  useEffect(() => {
    if (!follow) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [follow, lines]);

  const handleScroll = (): void => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    if (distance > 48) {
      if (follow) setFollow(false);
    } else if (distance <= 8) {
      if (!follow) setFollow(true);
    }
  };

  const jumpToBottom = (): void => {
    setFollow(true);
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  };

  const levelLabel = t(`containers.logs.level.${level}`);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={paused ? t("containers.logs.resume") : t("containers.logs.pause")}
          title={paused ? t("containers.logs.resume") : t("containers.logs.pause")}
          onClick={() => setPaused(!paused)}
        >
          <span aria-hidden="true" className={paused ? "icon-[solar--play-linear] size-4" : "icon-[solar--pause-linear] size-4"} />
        </Button>
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${paused ? "bg-amber-500" : follow ? "bg-emerald-500" : "bg-foreground/30"}`} />
          {paused ? t("containers.logs.paused") : follow ? t("containers.logs.following") : t("containers.logs.detached")}
        </span>
        <div className="relative min-w-0 max-w-56 flex-1">
          <span aria-hidden="true" className="icon-[solar--magnifier-linear] pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("containers.logs.searchPlaceholder")}
            aria-label={t("containers.logs.searchPlaceholder")}
            className={`${INPUT_FILL_CLASS} h-7 pl-7 pr-7`}
          />
          {query ? (
            <button
              type="button"
              aria-label={t("containers.logs.clearSearch")}
              title={t("containers.logs.clearSearch")}
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="icon-[solar--close-circle-linear] block size-3.5" />
            </button>
          ) : null}
        </div>
        {query.trim() ? <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{t("containers.logs.matches", { count: visible.length })}</span> : null}
        <div className="ml-auto flex items-center gap-2">
          {error && lines.length > 0 ? <span className="text-[11px] text-amber-600 dark:text-amber-400" title={error}>{t("containers.logs.failed")}</span> : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={t("containers.logs.level.label")} title={t("containers.logs.level.label")}>
                <span aria-hidden="true" className="icon-[solar--filter-linear] size-3.5" />
                {levelLabel}
                <span aria-hidden="true" className="icon-[solar--alt-arrow-down-linear] size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t("containers.logs.level.label")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={level} onValueChange={(value) => setLevel(value as LevelFilter)}>
                {LEVELS.map((candidate) => (
                  <DropdownMenuRadioItem key={candidate} value={candidate}>{t(`containers.logs.level.${candidate}`)}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 border-t border-foreground/[0.06]">
        {status === "loading" && lines.length === 0 ? (
          <EmptyState icon="icon-[solar--document-text-linear]" title={t("containers.logs.loading")} />
        ) : status === "failed" && lines.length === 0 ? (
          <EmptyState icon="icon-[solar--danger-triangle-linear]" title={t("containers.logs.failed")} detail={error ?? undefined}>
            <Button variant="secondary" size="sm" onClick={retry}>{t("common.retry")}</Button>
          </EmptyState>
        ) : visible.length === 0 ? (
          <EmptyState
            icon="icon-[solar--document-text-linear]"
            title={lines.length ? t("containers.logs.noMatch") : t("containers.logs.empty")}
            detail={lines.length ? t("containers.logs.noMatchDetail") : t("containers.logs.emptyDetail")}
          />
        ) : (
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="log"
            aria-label={t("containers.section.logs")}
            className="h-full overflow-y-auto overscroll-contain pb-4 font-mono text-[11.5px] leading-[1.6]"
          >
            {visible.map((line, index) => (
              <ContainerLogLine key={`${line.timestamp}|${line.stream}|${index}`} line={line} query={query} />
            ))}
          </div>
        )}
        {!follow && visible.length > 0 ? (
          <button
            type="button"
            onClick={jumpToBottom}
            className="absolute bottom-4 left-1/2 z-10 flex h-7 -translate-x-1/2 items-center gap-1 rounded-full border border-foreground/10 bg-secondary px-3 text-[11px] font-medium text-foreground shadow-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span aria-hidden="true" className="icon-[solar--arrow-down-linear] size-3.5" />
            {t("containers.logs.backToBottom")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

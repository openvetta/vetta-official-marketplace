import { memo, type ReactElement } from "react";
import type { LogLine } from "../../../domain/docker-types";
import { formatLogTime, highlightText } from "../services/log-lines";

function LevelText({ text, query }: { text: string; query: string }): ReactElement {
  const segments = highlightText(text, query);
  if (segments.length === 1 && !segments[0]!.match) return <>{text}</>;
  return (
    <>
      {segments.map((segment, index) => (segment.match
        ? <mark key={index} className="rounded-[2px] bg-amber-400/30 text-inherit">{segment.text}</mark>
        : <span key={index}>{segment.text}</span>))}
    </>
  );
}

/** One log line. `content-visibility` keeps thousands of off-screen rows cheap to paint. */
export const ContainerLogLine = memo(function ContainerLogLine({ line, query }: { line: LogLine; query: string }): ReactElement {
  const stderr = line.stream === "stderr";
  const textClass = line.level === "error"
    ? "text-red-600 dark:text-red-400"
    : line.level === "warn"
      ? "text-amber-600 dark:text-amber-400"
      : "text-foreground/80";
  return (
    <div
      data-stream={line.stream}
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 19px" }}
      className="flex items-baseline gap-2 px-4 py-[1px] hover:bg-foreground/[0.03]"
    >
      <span className="shrink-0 select-none text-[10.5px] tabular-nums text-muted-foreground/50">{formatLogTime(line.timestamp)}</span>
      {stderr
        ? <span className="shrink-0 rounded bg-red-500/10 px-1 text-[9px] font-semibold uppercase leading-4 text-red-600 dark:text-red-400">err</span>
        : <span aria-hidden="true" className="w-[22px] shrink-0" />}
      <span className={`min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] ${textClass}`}>
        <LevelText text={line.text} query={query} />
      </span>
    </div>
  );
});

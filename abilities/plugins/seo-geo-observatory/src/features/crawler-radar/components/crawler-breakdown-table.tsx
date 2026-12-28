import type { CloudflareCrawlerSeries } from "../../../domain/observatory-types";
import { StatusDot, type Tone } from "../../../shared/components/status-dot";
import { formatBytes, formatCompactNumber, formatPercent } from "../../../shared/formatters/metric-formatters";

export interface CrawlerBreakdownTableProps {
  crawlers: CloudflareCrawlerSeries[];
}

function catTone(cat: CloudflareCrawlerSeries["category"]): Tone {
  if (cat === "search") return "success";
  if (cat === "ai-search") return "info";
  if (cat === "ai-training") return "warn";
  return "neutral";
}

export function CrawlerBreakdownTable({ crawlers }: CrawlerBreakdownTableProps) {
  if (crawlers.length === 0) {
    return <p className="p-4 text-[12px] text-muted-foreground">No matching Search or AI crawler traffic in this window.</p>;
  }

  return (
    <div className="overflow-x-auto p-4">
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th className="pb-2.5 pr-2 font-medium">Crawler</th>
            <th className="pb-2.5 px-2 font-medium">Group</th>
            <th className="pb-2.5 px-2 font-medium text-right">Requests</th>
            <th className="pb-2.5 px-2 font-medium text-right">Bandwidth</th>
            <th className="pb-2.5 px-2 font-medium text-right">2xx</th>
            <th className="pb-2.5 px-2 font-medium text-right">4xx/5xx</th>
            <th className="pb-2.5 pl-2 font-medium text-right">Cache</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {crawlers.map((row) => {
            const errCount = row.status4xx + row.status5xx;
            const errRate = row.requests > 0 ? errCount / row.requests : 0;
            return (
              <tr key={row.crawler}>
                <td className="py-2.5 pr-2 font-mono font-medium text-foreground">
                  {row.crawler}
                  <span className="ml-1.5 font-sans text-[11px] font-normal text-muted-foreground">{row.vendor}</span>
                </td>
                <td className="py-2.5 px-2">
                  <StatusDot label={row.category} tone={catTone(row.category)} />
                </td>
                <td className="py-2.5 px-2 text-right tabular-nums font-medium">{formatCompactNumber(row.requests)}</td>
                <td className="py-2.5 px-2 text-right tabular-nums text-muted-foreground">{formatBytes(row.bytes)}</td>
                <td className="py-2.5 px-2 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCompactNumber(row.status2xx)}
                </td>
                <td className={`py-2.5 px-2 text-right tabular-nums ${errRate >= 0.1 ? "text-destructive font-medium" : "text-muted-foreground"}`}>
                  {formatCompactNumber(errCount)}
                </td>
                <td className="py-2.5 pl-2 text-right tabular-nums text-muted-foreground">{formatPercent(row.cacheHitRatio)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import type { CrawlerMatrixEntry } from "../../../domain/observatory-types";
import { StatusDot, type Tone } from "../../../shared/components/status-dot";

export interface CrawlerMatrixGridProps {
  entries: CrawlerMatrixEntry[];
}

export function CrawlerMatrixGrid({ entries }: CrawlerMatrixGridProps) {
  const { t } = useTranslation();

  const stateMeta = (state: CrawlerMatrixEntry["effectiveState"]): { label: string; tone: Tone } => {
    if (state === "allowed") return { label: t("audit.stateAllowed"), tone: "success" };
    if (state === "blocked_by_robots") return { label: t("audit.stateBlockedRobots"), tone: "danger" };
    if (state === "blocked_by_edge") return { label: t("audit.stateBlockedEdge"), tone: "warn" };
    return { label: t("audit.stateUnknown"), tone: "neutral" };
  };

  const searchGroup = entries.filter((e) => e.category === "search" || e.category === "ai-search" || e.category === "ai-agent");
  const trainingGroup = entries.filter((e) => e.category === "ai-training");

  const renderGroup = (id: string, title: string, items: CrawlerMatrixEntry[]) => (
    <SettingSection section={{ id, title }}>
      <div className="grid grid-cols-1 md:grid-cols-2">
        {items.map((item) => {
          const meta = stateMeta(item.effectiveState);
          return (
            <div
              key={item.token}
              className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-muted/35 transition-colors"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium font-mono text-foreground truncate">{item.token}</span>
                  <span className="text-[11px] text-muted-foreground truncate">{item.vendor}</span>
                </div>
                <div className="text-[11px] text-muted-foreground/80 truncate">
                  robots: {item.matchedRule ?? item.robotsState}
                  {item.edgeStatusCode ? ` · HTTP ${item.edgeStatusCode}` : ""}
                </div>
              </div>
              <StatusDot label={meta.label} tone={meta.tone} />
            </div>
          );
        })}
      </div>
    </SettingSection>
  );

  return (
    <div>
      {renderGroup("crawlers-search", t("audit.searchCrawlersGroup"), searchGroup)}
      {renderGroup("crawlers-training", t("audit.trainingCrawlersGroup"), trainingGroup)}
    </div>
  );
}

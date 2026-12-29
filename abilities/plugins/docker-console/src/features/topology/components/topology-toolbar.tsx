import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { MotionSelect, SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import type { ReactElement } from "react";
import { ALL_PROJECTS, type ProjectOption } from "../services/topology-layout";

export function TopologyToolbar({ showAll, onShowAllChange, focus, onFocusChange, projects, visibleCount, totalCount, onZoomIn, onZoomOut, onFit }: {
  showAll: boolean;
  onShowAllChange: (showAll: boolean) => void;
  focus: string;
  onFocusChange: (focus: string) => void;
  projects: readonly ProjectOption[];
  visibleCount: number;
  totalCount: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const options = [
    { value: ALL_PROJECTS, label: t("topology.focus.all") },
    ...projects.map((project) => ({
      value: project.key,
      label: `${project.project ?? t("topology.focus.standalone")} · ${project.count}`
    }))
  ];

  return (
    <div className="flex h-11 shrink-0 flex-wrap items-center gap-2 border-b border-foreground/[0.08] px-4">
      <MotionSelect
        value={focus}
        onValueChange={onFocusChange}
        options={options}
        aria-label={t("topology.focus.label")}
        triggerClassName="max-w-[240px]"
      />
      <SegmentedControl
        items={[
          { key: "active", label: t("topology.filter.active") },
          { key: "all", label: t("topology.filter.all") }
        ]}
        value={showAll ? "all" : "active"}
        onChange={(next) => onShowAllChange(next === "all")}
      />
      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
        {t("topology.count", { visible: visibleCount, total: totalCount })}
      </span>
      <div className="ml-auto flex items-center gap-0.5">
        <Button variant="ghost" size="icon-sm" aria-label={t("topology.zoom.out")} title={t("topology.zoom.out")} onClick={onZoomOut}>
          <span aria-hidden="true" className="icon-[solar--minus-circle-linear] size-4" />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={t("topology.zoom.in")} title={t("topology.zoom.in")} onClick={onZoomIn}>
          <span aria-hidden="true" className="icon-[solar--add-circle-linear] size-4" />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={t("topology.zoom.fit")} title={t("topology.zoom.fit")} onClick={onFit}>
          <span aria-hidden="true" className="icon-[solar--maximize-square-minimalistic-linear] size-4" />
        </Button>
      </div>
    </div>
  );
}

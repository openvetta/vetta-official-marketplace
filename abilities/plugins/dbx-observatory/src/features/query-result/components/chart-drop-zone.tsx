import { useDroppable } from "@dnd-kit/core";
import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";

export const CHART_ZONE_ID = "chart-zone";

/** Covers the toolbar while a column is dragged, so the headers stay where the pointer expects them. */
export function ChartDropZone(): ReactElement {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({ id: CHART_ZONE_ID });
  return (
    <div
      ref={setNodeRef}
      className={`absolute inset-x-3 bottom-2 top-0 z-20 flex items-center justify-center gap-2 rounded-xl text-[12px] transition-colors ${
        isOver ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground"
      }`}
    >
      <span aria-hidden="true" className="icon-[solar--chart-2-linear] size-4" />
      {t("chart.dropHere")}
    </div>
  );
}

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslation } from "@vetta-org/plugin-sdk";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";
import type { ResultColumn } from "../../../../service/src/contract";
import type { SortState } from "../services/table-model";

interface ColumnHeaderProps {
  id: number;
  column: ResultColumn;
  width: number;
  numeric: boolean;
  sort: SortState | null;
  onSort: () => void;
  onResize: (width: number) => void;
}

const MIN_WIDTH = 56;
const MAX_WIDTH = 640;

/** Click sorts, drag moves, the right edge resizes. */
export function ColumnHeader({ id, column, width, numeric, sort, onSort, onResize }: ColumnHeaderProps): ReactElement {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: `column:${id}` });
  const sorted = sort?.column === id ? (sort.descending ? "descending" : "ascending") : "none";

  const startResize = (event: ReactPointerEvent<HTMLSpanElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const startX = event.clientX;
    handle.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent): void => onResize(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width + next.clientX - startX)));
    const stop = (): void => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };

  return (
    <div
      ref={setNodeRef}
      role="columnheader"
      aria-sort={sorted}
      style={{ width, transform: CSS.Translate.toString(transform), transition }}
      className={`group/column relative h-full shrink-0 ${isDragging ? "opacity-30" : ""}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        title={t("table.headerHint", { name: column.name, type: column.type ?? "?" })}
        onClick={onSort}
        className={`flex h-full w-full cursor-grab touch-none items-center gap-1 px-3 text-left outline-none hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.08] active:cursor-grabbing ${numeric ? "flex-row-reverse text-right" : ""}`}
      >
        <span className="min-w-0 truncate text-[12px] font-medium text-foreground">{column.name}</span>
        {sorted === "none" ? null : (
          <span
            aria-hidden="true"
            className={`size-3 shrink-0 text-primary ${sorted === "ascending" ? "icon-[solar--arrow-up-linear]" : "icon-[solar--arrow-down-linear]"}`}
          />
        )}
      </button>
      <span
        aria-hidden="true"
        onPointerDown={startResize}
        className="absolute inset-y-1.5 right-0 w-1.5 cursor-col-resize touch-none rounded-full opacity-0 transition-opacity hover:bg-primary group-hover/column:opacity-60"
      />
    </div>
  );
}

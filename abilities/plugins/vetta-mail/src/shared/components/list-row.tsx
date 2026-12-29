import type { ReactElement, ReactNode } from "react";

/** One selectable row of a left-hand list: who, when, and what about. */
export function ListRow({ leading, title, time, detail, strong = false, selected, onSelect }: {
  leading: ReactNode; title: ReactNode; time: string; detail: ReactNode; strong?: boolean; selected: boolean; onSelect: () => void;
}): ReactElement {
  return (
    <li>
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={onSelect}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left outline-none transition-colors focus-visible:bg-foreground/[0.06] ${selected ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.035]"}`}
      >
        {leading}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className={`min-w-0 flex-1 truncate text-[13px] ${strong ? "font-semibold text-foreground" : "text-foreground/85"}`}>{title}</span>
            <time className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{time}</time>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">{detail}</span>
        </span>
      </button>
    </li>
  );
}

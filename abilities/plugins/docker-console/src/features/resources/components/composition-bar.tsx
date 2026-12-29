import type { ReactElement } from "react";

export interface CompositionPart {
  key: string;
  label: string;
  bytes: number;
  colorClass: string;
}

/** One bar split by storage kind. Segment widths follow byte counts, not rounded percentages. */
export function CompositionBar({ parts, total, label }: { parts: readonly CompositionPart[]; total: number; label: string }): ReactElement {
  const visible = total > 0 ? parts.filter((part) => part.bytes > 0) : [];
  return (
    <div role="img" aria-label={label} className="flex h-2.5 w-full items-stretch gap-[2px] overflow-hidden rounded-full bg-foreground/[0.06]">
      {visible.map((part) => (
        <span
          key={part.key}
          title={`${part.label} · ${Math.round((part.bytes / total) * 100)}%`}
          className={`block min-w-[2px] rounded-full transition-[flex-grow] duration-500 ${part.colorClass}`}
          style={{ flexGrow: part.bytes, flexBasis: 0 }}
        />
      ))}
    </div>
  );
}

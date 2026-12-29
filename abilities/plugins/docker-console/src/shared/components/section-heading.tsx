import type { ReactElement, ReactNode } from "react";

/** Small caps-like heading over a hairline: the one line this plugin draws between groups. */
export function SectionHeading({ title, count, children }: { title: string; count?: number; children?: ReactNode }): ReactElement {
  return (
    <div className="flex h-8 items-center gap-2 border-b border-foreground/[0.08]">
      <h2 className="text-[11px] font-medium tracking-wide text-muted-foreground">{title}</h2>
      {count === undefined ? null : <span className="font-mono text-[11px] tabular-nums text-muted-foreground/60">{count}</span>}
      {children ? <div className="ml-auto flex items-center gap-1">{children}</div> : null}
    </div>
  );
}

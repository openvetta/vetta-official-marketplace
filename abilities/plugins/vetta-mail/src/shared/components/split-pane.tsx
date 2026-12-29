import type { ReactElement, ReactNode } from "react";

/** List on the left, the selected item on the right. */
export function SplitPane({ label, toolbar, list, children }: { label: string; toolbar?: ReactNode; list: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="flex h-full min-h-0 gap-2 text-foreground">
      <section aria-label={label} className="flex w-[21rem] shrink-0 flex-col pl-3 pt-2">
        {toolbar}
        {list}
      </section>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

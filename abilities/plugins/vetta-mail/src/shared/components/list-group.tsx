import type { ReactElement, ReactNode } from "react";

/** A titled run of rows in one of the left-hand lists. */
export function ListGroup({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section aria-label={title} className="mb-5">
      <h3 className="px-3 pb-1.5 pt-1 text-[11px] font-medium text-muted-foreground/80">{title}</h3>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

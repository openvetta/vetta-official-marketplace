import type { ReactElement, ReactNode } from "react";

/** One numbered step. Steps that cannot be done yet are visible but dimmed, so the whole way is clear from the start. */
export function ConnectStep({ number, title, titleFor, ready, last = false, children }: {
  number: number; title: string; titleFor?: string; ready: boolean; last?: boolean; children?: ReactNode;
}): ReactElement {
  const heading = "text-[13px] font-medium leading-5 text-foreground";
  return (
    <li className="grid grid-cols-[1.25rem_1fr] gap-x-3.5">
      <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] tabular-nums ${ready ? "bg-foreground text-background" : "bg-foreground/10 text-muted-foreground"}`}>{number}</span>
      <div className={`flex min-w-0 flex-col gap-2.5 ${last ? "" : "pb-7"} ${ready ? "" : "opacity-45"}`}>
        {titleFor ? <label htmlFor={titleFor} className={heading}>{title}</label> : <p className={heading}>{title}</p>}
        {children}
      </div>
    </li>
  );
}

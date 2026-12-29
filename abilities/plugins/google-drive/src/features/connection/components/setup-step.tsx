import type { ReactElement, ReactNode } from "react";

/** One numbered step. A step that cannot be done yet is visible but dimmed, so the whole way is clear from the start. */
export function SetupStep({ number, title, ready, done = false, children }: { number: number; title: string; ready: boolean; done?: boolean; children: ReactNode }): ReactElement {
  return (
    <li className="flex items-start gap-3.5">
      <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums ${ready ? "bg-foreground text-background" : "bg-foreground/10 text-muted-foreground"}`}>
        {done ? <span className="icon-[solar--check-read-linear] size-3.5" /> : number}
      </span>
      <div className={`flex min-w-0 flex-1 flex-col items-start gap-2.5 ${ready ? "" : "opacity-50"}`}>
        <h2 className="text-[13px] font-medium leading-5 text-foreground">{title}</h2>
        {children}
      </div>
    </li>
  );
}

import type { ReactElement, ReactNode } from "react";

export function EmptyState({ icon, title, detail, children }: { icon: string; title: string; detail?: string; children?: ReactNode }): ReactElement {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <span aria-hidden="true" className={`${icon} size-7 text-muted-foreground/50`} />
      <p className="text-[13px] font-medium text-foreground/85">{title}</p>
      {detail ? <p className="max-w-md text-[12px] leading-relaxed text-muted-foreground">{detail}</p> : null}
      {children ? <div className="mt-2 flex items-center gap-2">{children}</div> : null}
    </div>
  );
}

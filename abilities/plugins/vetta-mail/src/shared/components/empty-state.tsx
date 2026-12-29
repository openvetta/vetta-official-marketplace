import type { ReactElement } from "react";

export function EmptyState({ icon, title }: { icon: string; title: string }): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center">
      <span aria-hidden="true" className={`${icon} size-7 text-muted-foreground/40`} />
      <p className="max-w-xs text-[13px] leading-relaxed text-muted-foreground">{title}</p>
    </div>
  );
}

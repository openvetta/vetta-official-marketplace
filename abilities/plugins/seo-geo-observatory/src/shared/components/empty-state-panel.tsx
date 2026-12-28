import type { ReactNode } from "react";

/** Airy, borderless empty state matching Vetta Design Gallery and GitHub Workbench. */
export function EmptyStatePanel({
  iconClass,
  title,
  description,
  action,
}: {
  iconClass?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl bg-card/70 px-8 py-14 text-center flex flex-col items-center justify-center gap-4">
      {iconClass ? (
        <span className="size-11 rounded-2xl bg-muted flex items-center justify-center">
          <span className={`${iconClass} size-5 text-muted-foreground`} aria-hidden />
        </span>
      ) : null}
      <div className="space-y-1.5 max-w-md">
        <h3 className="text-[15px] font-semibold text-foreground">{title}</h3>
        <p className="text-[12px] text-muted-foreground leading-relaxed">{description}</p>
      </div>
      {action ? <div className="flex flex-wrap items-center justify-center gap-2 pt-1">{action}</div> : null}
    </div>
  );
}

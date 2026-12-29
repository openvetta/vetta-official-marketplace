import { cn } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import { AlertMarker } from "./alert-marker";

interface SectionPanelProps {
  title: string;
  description?: string;
  action?: ReactNode;
  alert?: boolean;
  className?: string;
  children: ReactNode;
}

/** Borderless surface: depth comes from a soft theme tint, rounding and whitespace only. */
export function SectionPanel({
  title,
  description,
  action,
  alert = false,
  className,
  children,
}: SectionPanelProps): ReactElement {
  return (
    <section aria-label={title} className={cn("rounded-2xl bg-card p-5", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
            {title}
            {alert ? <AlertMarker /> : null}
          </h3>
          {description ? (
            <p className="max-w-2xl text-[12px] leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

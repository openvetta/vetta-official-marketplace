import type { ReactElement, ReactNode } from "react";

interface StatePanelProps {
  icon: string;
  title: string;
  description?: string;
  steps?: readonly string[];
  tone?: "normal" | "error";
  action?: ReactNode;
  footnote?: string;
}

/** Airy explanation panel for empty, loading, missing-tool and failure states. */
export function StatePanel({
  icon,
  title,
  description,
  steps,
  tone = "normal",
  action,
  footnote,
}: StatePanelProps): ReactElement {
  return (
    <section
      aria-label={title}
      role={tone === "error" ? "alert" : undefined}
      className="flex flex-col items-center justify-center gap-4 rounded-2xl bg-card/70 px-6 py-14 text-center"
    >
      <span
        aria-hidden="true"
        className="flex size-11 items-center justify-center rounded-2xl bg-muted"
      >
        <span
          className={`${icon} size-5 ${tone === "error" ? "text-destructive" : "text-muted-foreground"}`}
        />
      </span>
      <div className="max-w-md space-y-1.5">
        <h3 className="text-[15px] font-semibold text-foreground">{title}</h3>
        {description ? (
          <p className="text-[12px] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {steps && steps.length > 0 ? (
        <ol className="mx-auto flex max-w-md list-decimal flex-col gap-1.5 pl-5 text-left text-[12px] leading-relaxed text-foreground/80">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {action ? <div className="flex flex-wrap items-center justify-center gap-2 pt-1">{action}</div> : null}
      {footnote ? (
        <p className="max-w-md text-[11px] leading-relaxed text-muted-foreground/80">{footnote}</p>
      ) : null}
    </section>
  );
}

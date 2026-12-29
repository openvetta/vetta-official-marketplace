import type { ReactElement, ReactNode } from "react";
import type { ConnectionLabel } from "../../domain/tool-payload";
import { EngineBadge } from "./engine-badge";

interface ToolCardProps {
  title: string;
  connection?: ConnectionLabel;
  database?: string | null;
  /** Short facts on the right, such as row count and duration. */
  meta?: ReactNode;
  tone?: "normal" | "warning" | "danger";
  busy?: boolean;
  children?: ReactNode;
}

const TONE_CLASS = {
  normal: "bg-card",
  warning: "bg-card shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-amber-500)_35%,transparent)]",
  danger: "bg-card shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_45%,transparent)]",
};

/** Shared frame of every DBX card in the conversation. */
export function ToolCard({ title, connection, database, meta, tone = "normal", busy = false, children }: ToolCardProps): ReactElement {
  return (
    <section aria-label={title} aria-busy={busy} className={`relative my-2 overflow-hidden rounded-2xl text-foreground ${TONE_CLASS[tone]}`}>
      {busy ? <span aria-hidden="true" className="dbx-beam absolute inset-x-0 top-0 h-0.5" /> : null}
      <header className="flex min-h-11 items-center gap-2.5 px-3 py-2">
        {connection ? (
          <EngineBadge type={connection.type} />
        ) : (
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-foreground/[0.07] text-muted-foreground">
            <span aria-hidden="true" className="icon-[solar--database-linear] size-3.5" />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {connection?.name ?? title}
          {connection && database ? <span className="font-normal text-muted-foreground"> / {database}</span> : null}
        </span>
        {meta ? <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">{meta}</span> : null}
      </header>
      {children}
    </section>
  );
}

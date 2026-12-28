import type { ReactNode } from "react";
import { cn } from "@vetta-org/ui";

export type Tone = "neutral" | "success" | "warn" | "danger" | "info";

const DOT_CLASS: Record<Tone, string> = {
  neutral: "bg-muted-foreground/45",
  success: "bg-emerald-500",
  warn: "bg-amber-500",
  danger: "bg-destructive",
  info: "bg-primary",
};

const TEXT_CLASS: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  success: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-600 dark:text-amber-400",
  danger: "text-destructive",
  info: "text-primary",
};

/** Quiet inline status indicator: one tiny dot + calm label, zero bordered pill noise. */
export function StatusDot({
  label,
  tone = "neutral",
  className,
}: {
  label: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap", TEXT_CLASS[tone], className)}>
      <span className={cn("size-1.5 rounded-full shrink-0", DOT_CLASS[tone])} aria-hidden />
      <span>{label}</span>
    </span>
  );
}

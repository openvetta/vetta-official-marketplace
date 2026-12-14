import { type ButtonHTMLAttributes, type ReactElement } from "react";

const TONE = {
  quiet: "bg-muted/60 text-foreground hover:bg-muted",
  primary: "bg-primary/10 text-primary hover:bg-primary/15"
} as const;

/** A flat, borderless button; `primary` marks the one action a section is waiting for. */
export function Button({ tone = "quiet", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONE }): ReactElement {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${TONE[tone]} ${className}`}
      {...props}
    />
  );
}

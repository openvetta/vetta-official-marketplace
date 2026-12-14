import { useId, type InputHTMLAttributes, type ReactElement } from "react";

export const INPUT_CLASS =
  "w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-primary/60 aria-[invalid=true]:border-destructive/60";

/** A labelled input; the hint or error is tied to it with aria-describedby, not folded into the label. */
export function TextField({ label, error, hint, ...input }: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
  hint?: string;
}): ReactElement {
  const id = useId();
  const message = error ?? hint;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-foreground">{label}</label>
      <input {...input} id={id} aria-invalid={error ? true : undefined} aria-describedby={message ? `${id}-message` : undefined} className={INPUT_CLASS} />
      {message ? <span id={`${id}-message`} className={`block text-[11px] ${error ? "text-destructive" : "text-muted-foreground"}`} role={error ? "alert" : undefined}>{message}</span> : null}
    </div>
  );
}

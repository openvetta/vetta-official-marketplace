import type { ReactElement, ReactNode } from "react";

export function ProblemNotice({ children }: { children: ReactNode }): ReactElement {
  return (
    <p role="alert" className="flex items-start gap-2 text-[12px] leading-relaxed text-destructive">
      <span aria-hidden="true" className="icon-[solar--danger-circle-linear] mt-[3px]! size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

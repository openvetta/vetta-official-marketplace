import type { ReactElement, ReactNode } from "react";

/** One line of the letter head. Reading and editing share it, so nothing moves when Edit is pressed. */
export function DraftFieldRow({ label, editing = false, children }: { label: string; editing?: boolean; children: ReactNode }): ReactElement {
  const Row = editing ? "label" : "div";
  return (
    <Row className={`grid grid-cols-[3.5rem_1fr] gap-3 text-[13px] ${editing ? "items-center py-1" : "items-baseline py-1.5"}`}>
      <span className="text-[12px] text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-wrap gap-x-3 break-words text-foreground">{children}</span>
    </Row>
  );
}

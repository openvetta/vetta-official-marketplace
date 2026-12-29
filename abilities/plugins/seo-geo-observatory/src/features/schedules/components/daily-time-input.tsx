import { useState } from "react";
import { INPUT_FILL_CLASS, Input, cn } from "@vetta-org/ui";
import { isDailyTime } from "../../../domain/schedule-settings";

export interface DailyTimeInputProps {
  value: string;
  disabled: boolean;
  label: string;
  onCommit: (time: string) => void;
}

/** Commits on blur or Enter, so half-typed times never reschedule the task. */
export function DailyTimeInput({ value, disabled, label, onCommit }: DailyTimeInputProps) {
  const [draft, setDraft] = useState(value);

  const commit = () => {
    if (!isDailyTime(draft)) {
      setDraft(value);
    } else if (draft !== value) {
      onCommit(draft);
    }
  };

  return (
    <Input
      type="time"
      aria-label={label}
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      className={cn(INPUT_FILL_CLASS, "w-28 text-[12px] tabular-nums")}
    />
  );
}

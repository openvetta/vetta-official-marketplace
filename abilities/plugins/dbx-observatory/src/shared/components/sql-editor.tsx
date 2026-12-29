import type { ReactElement } from "react";
import { SqlCode } from "./sql-code";

interface SqlEditorProps {
  value: string;
  dbType: string;
  label: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  /** Cmd/Ctrl + Enter. */
  onSubmit?: () => void;
}

const TEXT_CLASS = "col-start-1 row-start-1 m-0 min-w-0 whitespace-pre-wrap break-words px-4 py-3 font-mono text-[12.5px] leading-5";

/** A transparent textarea over colored text; both share one grid cell, so the editor grows with its content. */
export function SqlEditor({ value, dbType, label, readOnly = false, onChange, onSubmit }: SqlEditorProps): ReactElement {
  return (
    <div className="max-h-80 overflow-auto rounded-xl bg-foreground/[0.04] focus-within:bg-foreground/[0.06]">
      <div className="grid">
        <pre aria-hidden={!readOnly} className={TEXT_CLASS}>
          <SqlCode sql={value} dbType={dbType} />
          {/* A trailing newline has no height in <pre> without this. */}
          {"\u200b"}
        </pre>
        {readOnly ? null : (
          <textarea
            aria-label={label}
            rows={1}
            value={value}
            spellCheck={false}
            autoCapitalize="off"
            onChange={(event) => onChange?.(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              onSubmit?.();
            }}
            className={`${TEXT_CLASS} resize-none overflow-hidden bg-transparent text-transparent caret-foreground outline-none`}
          />
        )}
      </div>
    </div>
  );
}

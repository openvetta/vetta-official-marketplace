import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement, useState } from "react";

/** A command to read or copy. */
export function CodeLine({ text }: { text: string }): ReactElement {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="group flex items-start gap-2 rounded-md bg-foreground/[0.05] px-2.5 py-1.5">
      <code className="min-w-0 flex-1 whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">{text}</code>
      <button
        type="button"
        title={t(copied ? "common.copied" : "common.copy")}
        aria-label={t(copied ? "common.copied" : "common.copy")}
        className="shrink-0 rounded p-0.5 text-muted-foreground opacity-60 outline-none hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1_500);
          }, () => {});
        }}
      >
        <span aria-hidden="true" className={`block size-3.5 ${copied ? "icon-[solar--check-circle-linear]" : "icon-[solar--copy-linear]"}`} />
      </button>
    </div>
  );
}

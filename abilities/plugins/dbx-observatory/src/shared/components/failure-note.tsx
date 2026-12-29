import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { ToolErrorCode } from "../../domain/tool-payload";
import { failureCopy } from "../i18n/failure-copy";

export function FailureNote({ error }: { error: { code: ToolErrorCode; message: string } }): ReactElement {
  const { t } = useTranslation();
  const { title, detail } = failureCopy(error, t);
  return (
    <div role="alert" className="mx-3 mb-3 rounded-xl bg-destructive/10 px-4 py-3 text-[12.5px]">
      <p className="font-medium text-destructive">{title}</p>
      {detail ? <p className="mt-1 whitespace-pre-wrap break-words font-mono text-[12px] text-foreground/80">{detail}</p> : null}
    </div>
  );
}

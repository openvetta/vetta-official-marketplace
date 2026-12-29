import { useTranslation } from "@vetta-org/plugin-sdk";
import { FileIcon } from "@vetta-org/theme-ui/plugin-ui";
import type { ReactElement } from "react";
import type { DriveFile } from "../../../domain/drive-client";
import { iconName, kindOf } from "../../../domain/file-kinds";
import { formatFileTime } from "../../../shared/formatters/local-time";

export function FileRow({ file, onOpen }: { file: DriveFile; onOpen: () => void }): ReactElement {
  const { t, locale } = useTranslation();
  const kind = kindOf(file.mimeType);
  const google = file.mimeType.startsWith("application/vnd.google-apps.") && kind !== "unsupported";
  return (
    <li>
      <button
        type="button"
        title={t("files.open")}
        disabled={!file.webViewLink}
        onClick={onOpen}
        className="group flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left outline-none transition-colors hover:bg-foreground/[0.035]! focus-visible:bg-foreground/[0.06]!"
      >
        <FileIcon name={iconName(file)} className="h-5 w-5" />
        <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{file.name}</span>
        <span aria-hidden="true" className="icon-[solar--square-top-down-linear] size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
        {google ? <span className="shrink-0 text-[12px] text-muted-foreground">{t(`kind.${kind}`)}</span> : null}
        <time className="w-24 shrink-0 whitespace-nowrap text-right text-[12px] tabular-nums text-muted-foreground" dateTime={file.modifiedTime}>{formatFileTime(file.modifiedTime, locale)}</time>
      </button>
    </li>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { FileEntry } from "../../../domain/item-detail";

/** Changed files with per-file line counts. */
export function FileList({ files, total }: { files: FileEntry[]; total: number }): ReactElement {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-0.5">
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {files.map((file) => (
                    <li key={file.path} className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="min-w-0 flex-1 truncate" title={file.path}>
                            {file.path}
                        </span>
                        <span className="text-emerald-600 tabular-nums dark:text-emerald-400">+{file.additions}</span>
                        <span className="text-red-600 tabular-nums dark:text-red-400">-{file.deletions}</span>
                    </li>
                ))}
            </ul>
            {total > files.length ? <p className="m-0 text-[11px] text-muted-foreground">{t("detail.files.more", { count: total - files.length })}</p> : null}
        </div>
    );
}

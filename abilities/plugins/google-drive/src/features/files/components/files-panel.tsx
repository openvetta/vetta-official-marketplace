import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Input, Spin } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { DriveCenter } from "../../../domain/drive-center";
import { EmptyState } from "../../../shared/components/empty-state";
import { ProblemNotice } from "../../../shared/components/problem-notice";
import { SOFT_INPUT_CLASS } from "../../../shared/input-style";
import { useDriveCenter } from "../../../shared/use-drive-center";
import { useDriveFiles } from "../hooks/use-drive-files";
import { FileRow } from "./file-row";

export function FilesPanel({ center }: { center: DriveCenter }): ReactElement {
  const { t } = useTranslation();
  const { revision, problem, connecting } = useDriveCenter(center);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const { files, error, loading, refresh, loadMore } = useDriveFiles(center, revision, query);
  const notice = problem ?? error;
  return (
    <div className="h-full overflow-y-auto text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 pb-12 pt-6">
        <h1 className="px-3 text-[20px] font-semibold tracking-tight">{t("files.title")}</h1>
        <p className="mb-6 mt-1.5 px-3 text-[13px] leading-relaxed text-muted-foreground">{t("files.subtitle")}</p>
        <form className="mb-3 flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); setQuery(text.trim()); }}>
          <span className="relative min-w-0 flex-1">
            <span aria-hidden="true" className="icon-[solar--magnifier-linear] pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              className={SOFT_INPUT_CLASS}
              style={{ paddingLeft: "2.25rem" }}
              placeholder={t("files.search")}
              aria-label={t("files.search")}
              value={text}
              onChange={(event) => { setText(event.target.value); if (!event.target.value) setQuery(""); }}
            />
          </span>
          <Button type="button" variant="ghost" size="icon" aria-label={t("files.refresh")} title={t("files.refresh")} disabled={loading} onClick={refresh}>
            <span aria-hidden="true" className={`icon-[solar--refresh-linear] size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </form>
        {connecting ? (
          <div role="status" className="mb-3 flex items-center gap-3 rounded-xl bg-foreground/[0.04] py-2 pl-4 pr-2 text-[12px] text-muted-foreground">
            <Spin size="sm" />
            <span className="min-w-0 flex-1">{t("connect.waiting")}</span>
            <Button variant="ghost" size="sm" onClick={() => center.cancelSignIn()}>{t("common.cancel")}</Button>
          </div>
        ) : null}
        {center.limited && !connecting ? (
          <div className="mb-3 flex items-center gap-3 rounded-xl bg-foreground/[0.04] py-2 pl-4 pr-2">
            <div className="min-w-0 flex-1"><ProblemNotice>{t("connect.limited")}</ProblemNotice></div>
            <Button variant="ghost" size="sm" onClick={() => void center.signIn()}>{t("connect.again")}</Button>
          </div>
        ) : null}
        {notice ? <div className="px-3 py-2"><ProblemNotice>{notice}</ProblemNotice></div> : null}
        {!files && !error ? <div className="flex flex-1 items-center justify-center text-muted-foreground"><Spin /></div> : null}
        {files?.length === 0 && !error ? <EmptyState icon="icon-[solar--folder-with-files-linear]" title={t(query ? "files.noMatches" : "files.empty")} /> : null}
        {files && files.length > 0 ? <ul className="flex flex-col gap-0.5">{files.map((file) => <FileRow key={file.id} file={file} onOpen={() => center.openExternal(file.webViewLink!)} />)}</ul> : null}
        {loadMore ? <Button variant="ghost" size="sm" className="mt-3 self-center" disabled={loading} onClick={loadMore}>{t("files.more")}</Button> : null}
      </div>
    </div>
  );
}

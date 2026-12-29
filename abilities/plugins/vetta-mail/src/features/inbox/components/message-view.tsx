import { useTranslation } from "@vetta-org/plugin-sdk";
import { FileIcon } from "@vetta-org/theme-ui/plugin-ui";
import { Spin } from "@vetta-org/ui";
import { useCallback, type ReactElement } from "react";
import type { MailAddress } from "../../../../service/src/contract";
import type { MailCenter } from "../../../domain/mail-center";
import { AddressText } from "../../../shared/components/address-text";
import { EmptyState } from "../../../shared/components/empty-state";
import { SenderAvatar } from "../../../shared/components/sender-avatar";
import { formatFileSize } from "../../../shared/formatters/file-size";
import { formatAddress } from "../../../domain/recipients";
import { useMessage } from "../hooks/use-inbox";
import { HtmlBody } from "./html-body";

function Recipients({ label, list }: { label: string; list: readonly MailAddress[] }): ReactElement | null {
  if (list.length === 0) return null;
  return (
    <div className="flex gap-2">
      <dt className="shrink-0">{label}</dt>
      <dd className="flex min-w-0 flex-wrap gap-x-3">{list.map((entry, index) => <AddressText key={index} recipient={formatAddress(entry)} />)}</dd>
    </div>
  );
}

export function MessageView({ center, id }: { center: MailCenter; id: string | undefined }): ReactElement {
  const { t, locale } = useTranslation();
  const loaded = useMessage(center, id);
  const openLink = useCallback((url: string) => center.openExternal(url), [center]);
  if (!id) return <EmptyState icon="icon-[solar--letter-opened-linear]" title={t("inbox.selectMessage")} />;
  if (!loaded) return <div className="flex flex-1 items-center justify-center text-muted-foreground"><Spin /></div>;
  if (!loaded.message) return <EmptyState icon="icon-[solar--danger-circle-linear]" title={loaded.error ?? ""} />;
  const { message } = loaded;
  const { name, address = "" } = message.from[0] ?? {};
  const sender = name || address || t("mail.unknownSender");
  return (
    <article className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-10 pb-16 pt-6">
        <h2 className="break-words text-[20px] font-semibold leading-snug tracking-tight text-foreground">{message.subject || t("mail.noSubject")}</h2>
        <header className="mb-8 mt-6 flex items-start gap-3">
          <SenderAvatar name={sender} address={address} large />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-medium text-foreground">
              {sender}
              {name ? <span className="break-all font-normal text-muted-foreground">{address}</span> : null}
            </p>
            <dl className="mt-1 flex flex-col gap-0.5 text-[12px] text-muted-foreground">
              <Recipients label={t("mail.to")} list={message.to} />
              <Recipients label={t("mail.cc")} list={message.cc} />
            </dl>
          </div>
          {message.date ? <time className="shrink-0 text-[12px] leading-5 tabular-nums text-muted-foreground" dateTime={message.date}>{new Date(message.date).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</time> : null}
        </header>
        {message.html ? <HtmlBody key={message.id} html={message.html} title={message.subject || t("mail.noSubject")} onOpenLink={openLink} /> : (
          <p className="whitespace-pre-wrap break-words text-[14px] leading-[1.75] text-foreground/90">{message.text || t("mail.noText")}</p>
        )}
        {message.textTruncated && !message.html ? <p className="mt-4 text-[12px] text-muted-foreground">{t("mail.truncated")}</p> : null}
        {message.attachments.length > 0 ? (
          <section className="mt-10">
            <h3 className="text-[12px] text-muted-foreground">{t("mail.attachments")}</h3>
            <ul className="mt-2.5 flex flex-wrap gap-2">
              {message.attachments.map((file, index) => (
                <li key={index} className="flex max-w-full items-center gap-2 rounded-xl bg-foreground/[0.05] px-3 py-2.5 text-[12px] text-foreground">
                  <FileIcon name={file.filename} className="h-4 w-4" />
                  <span className="min-w-0 truncate">{file.filename}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{formatFileSize(file.size)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </article>
  );
}

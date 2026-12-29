import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { MailDraft } from "../../../domain/draft-store";
import type { MailCenter } from "../../../domain/mail-center";
import { AddressText } from "../../../shared/components/address-text";
import { ProblemNotice } from "../../../shared/components/problem-notice";
import { useMailCenter } from "../../../shared/use-mail-center";
import { useDraftActions } from "../hooks/use-draft-actions";
import { DraftFieldRow } from "./draft-field-row";
import { DraftFieldsForm } from "./draft-fields-form";

interface DraftItemProps {
  center: MailCenter;
  draft: MailDraft;
  /** Take the height of the surrounding pane instead of the height of the text. */
  fill?: boolean;
}

/** One draft with everything that would go out, and the only Send button in the plugin. */
export function DraftItem({ center, draft, fill = false }: DraftItemProps): ReactElement {
  const { t, locale } = useTranslation();
  const { accounts = [] } = useMailCenter(center);
  const { fields, problem, edit, change, cancel, save, send, discard } = useDraftActions(center, draft);
  const from = accounts.find((account) => account.id === draft.accountId)?.email;
  const editable = draft.status === "draft";
  const error = problem ?? draft.error ?? (from ? undefined : t("draft.accountGone"));
  const inner = fill ? "mx-auto w-full max-w-4xl px-10" : "px-5";
  return (
    <article className={`flex flex-col text-foreground ${fill ? "min-h-0 flex-1" : ""}`} aria-label={draft.subject || t("mail.noSubject")}>
      <div className={fill ? "min-h-0 flex-1 overflow-y-auto" : ""}>
        <div className={`${inner} ${fill ? "pb-10 pt-6" : "pb-3 pt-4"}`}>
          <DraftFieldRow label={t("mail.from")}>{from ? <AddressText recipient={from} /> : "—"}</DraftFieldRow>
          {fields ? <DraftFieldsForm fields={fields} onChange={change} /> : (
            <>
              <DraftFieldRow label={t("mail.to")}>{draft.to.length > 0 ? draft.to.map((recipient) => <AddressText key={recipient} recipient={recipient} />) : "—"}</DraftFieldRow>
              {draft.cc.length > 0 ? <DraftFieldRow label={t("mail.cc")}>{draft.cc.map((recipient) => <AddressText key={recipient} recipient={recipient} />)}</DraftFieldRow> : null}
              <DraftFieldRow label={t("mail.subject")}><span className="font-medium">{draft.subject || t("mail.noSubject")}</span></DraftFieldRow>
              <p className={`whitespace-pre-wrap break-words pt-6 text-[14px] leading-[1.75] text-foreground/90 ${fill ? "" : "max-h-80 overflow-y-auto"}`}>{draft.text}</p>
            </>
          )}
        </div>
      </div>
      <footer>
        <div className={`${inner} flex flex-col gap-3 ${fill ? "pb-6 pt-3" : "pb-4 pt-3"}`}>
          {error && draft.status !== "sent" ? <ProblemNotice>{error}</ProblemNotice> : null}
          {draft.status === "sent" ? (
            <p role="status" className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <span aria-hidden="true" className="icon-[solar--check-circle-linear] size-4 shrink-0 text-emerald-500" />
              {t("draft.sent", { time: new Date(draft.sentAt ?? draft.updatedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) })}
              {draft.rejected ? <span className="text-destructive">{t("draft.rejected", { list: draft.rejected.join(", ") })}</span> : null}
            </p>
          ) : (
            <div className="flex items-center gap-1.5">
              {fields ? (
                <>
                  <Button onClick={() => void save()}>{t("common.save")}</Button>
                  <Button variant="ghost" onClick={cancel}>{t("common.cancel")}</Button>
                </>
              ) : (
                <>
                  <Button variant="primary" disabled={!editable || !from || draft.to.length + draft.cc.length === 0} onClick={() => void send()}>
                    {editable ? <span aria-hidden="true" className="icon-[solar--plain-linear] size-4" /> : <Spin size="sm" />}
                    {t(editable ? "draft.send" : "draft.sending")}
                  </Button>
                  <Button variant="ghost" disabled={!editable} onClick={edit}>{t("draft.edit")}</Button>
                  <span className="flex-1" />
                  <Button variant="ghost" disabled={!editable} onClick={() => void discard()}>{t("draft.discard")}</Button>
                </>
              )}
            </div>
          )}
        </div>
      </footer>
    </article>
  );
}

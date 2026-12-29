import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { MailSummary } from "../../../../service/src/contract";
import type { MailAccount } from "../../../domain/account-store";
import { ListRow } from "../../../shared/components/list-row";
import { ProviderMark } from "../../../shared/components/provider-mark";
import { SenderAvatar } from "../../../shared/components/sender-avatar";
import { dayGroupOf, formatClock, formatMailTime } from "../../../shared/formatters/local-time";

interface MessageListItemProps {
  message: MailSummary;
  /** Which mailbox it came to, when several are listed together. */
  account: MailAccount | undefined;
  selected: boolean;
  onSelect: () => void;
}

export function MessageListItem({ message, account, selected, onSelect }: MessageListItemProps): ReactElement {
  const { t, locale } = useTranslation();
  const { name, address = "" } = message.from[0] ?? {};
  const sender = name || address || t("mail.unknownSender");
  const time = message.date && dayGroupOf(message.date) !== "earlier" ? formatClock(message.date, locale) : formatMailTime(message.date, locale);
  return (
    <ListRow
      leading={(
        <span className="relative flex shrink-0">
          <SenderAvatar name={sender} address={address} />
          {message.unread ? <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-background bg-primary"><span className="sr-only">{t("mail.unread")}</span></span> : null}
        </span>
      )}
      title={sender}
      time={time}
      strong={message.unread}
      selected={selected}
      onSelect={onSelect}
      detail={(
        <>
          <span className="min-w-0 flex-1 truncate">{message.subject || t("mail.noSubject")}</span>
          {message.hasAttachments ? <span role="img" aria-label={t("mail.hasAttachments")} className="icon-[solar--paperclip-linear] size-3.5 shrink-0" /> : null}
          {account ? <span className="flex shrink-0" title={account.email}><ProviderMark small email={account.email} imapHost={account.imap.host} /><span className="sr-only">{account.email}</span></span> : null}
        </>
      )}
    />
  );
}

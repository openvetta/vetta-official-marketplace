import { useTranslation } from "@vetta-org/plugin-sdk";
import { ScrollFade } from "@vetta-org/theme-ui/plugin-ui";
import { Spin } from "@vetta-org/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { MailAccount } from "../../../domain/account-store";
import type { MailCenter } from "../../../domain/mail-center";
import { EmptyState } from "../../../shared/components/empty-state";
import { ListGroup } from "../../../shared/components/list-group";
import { ProblemNotice } from "../../../shared/components/problem-notice";
import { SplitPane } from "../../../shared/components/split-pane";
import { dayGroupOf, type DayGroup } from "../../../shared/formatters/local-time";
import { useMailCenter } from "../../../shared/use-mail-center";
import { useInbox } from "../hooks/use-inbox";
import { InboxToolbar, type InboxFilter } from "./inbox-toolbar";
import { MessageListItem } from "./message-list-item";
import { MessageView } from "./message-view";

const GROUPS: readonly DayGroup[] = ["today", "yesterday", "earlier"];

interface InboxPanelProps {
  center: MailCenter;
  accounts: readonly MailAccount[];
  selected: string | undefined;
  onSelect: (id: string) => void;
}

export function InboxPanel({ center, accounts, selected, onSelect }: InboxPanelProps): ReactElement {
  const { t } = useTranslation();
  const { arrivals } = useMailCenter(center);
  const [filter, setFilter] = useState<InboxFilter>({ query: "", unread: false, account: "all" });
  const chosen = accounts.filter((account) => account.id === filter.account);
  // The chosen account may have been removed since.
  const shown = chosen.length > 0 ? chosen : accounts;
  const { messages, errors, loading, refresh } = useInbox(center, shown, arrivals, filter);
  useEffect(() => { center.clearUnseen(); }, [center, arrivals]);
  const emptyText = filter.query ? "inbox.noMatches" : filter.unread ? "inbox.noUnread" : "inbox.empty";
  return (
    <SplitPane
      label={t("inbox.title")}
      toolbar={(
        <InboxToolbar accounts={accounts} filter={filter} onFilter={(changes) => setFilter((current) => ({ ...current, ...changes }))} loading={loading} onRefresh={() => void refresh()} />
      )}
      list={(
        <>
          {errors.map((error) => <div key={error} className="px-3 pb-3"><ProblemNotice>{error}</ProblemNotice></div>)}
          {!messages ? <div className="flex flex-1 items-center justify-center text-muted-foreground"><Spin /></div> : null}
          {messages?.length === 0 && errors.length === 0 ? <EmptyState icon="icon-[solar--inbox-linear]" title={t(emptyText)} /> : null}
          {messages && messages.length > 0 ? (
            <ScrollFade className="min-h-0 flex-1 overflow-y-auto">
              {GROUPS.map((group) => {
                const members = messages.filter((message) => dayGroupOf(message.date) === group);
                return members.length === 0 ? null : (
                  <ListGroup key={group} title={t(`inbox.group.${group}`)}>
                    {members.map((message) => (
                      <MessageListItem
                        key={message.id}
                        message={message}
                        account={shown.length > 1 ? shown.find((account) => account.id === message.accountId) : undefined}
                        selected={message.id === selected}
                        onSelect={() => onSelect(message.id)}
                      />
                    ))}
                  </ListGroup>
                );
              })}
            </ScrollFade>
          ) : null}
        </>
      )}
    >
      <MessageView center={center} id={selected} />
    </SplitPane>
  );
}

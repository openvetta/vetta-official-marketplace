import { useTranslation } from "@vetta-org/plugin-sdk";
import { ScrollFade } from "@vetta-org/theme-ui/plugin-ui";
import { useState, type ReactElement } from "react";
import type { MailDraft } from "../../../domain/draft-store";
import type { MailCenter } from "../../../domain/mail-center";
import { nameIn } from "../../../domain/recipients";
import { EmptyState } from "../../../shared/components/empty-state";
import { ListGroup } from "../../../shared/components/list-group";
import { ListRow } from "../../../shared/components/list-row";
import { SenderAvatar } from "../../../shared/components/sender-avatar";
import { SplitPane } from "../../../shared/components/split-pane";
import { formatMailTime } from "../../../shared/formatters/local-time";
import { useMailCenter } from "../../../shared/use-mail-center";
import { DraftItem } from "./draft-item";

interface DraftsPanelProps {
  center: MailCenter;
  selected: string | undefined;
  onSelect: (id: string) => void;
}

export function DraftsPanel({ center, selected, onSelect }: DraftsPanelProps): ReactElement {
  const { t, locale } = useTranslation();
  const { drafts = [] } = useMailCenter(center);
  const waiting = drafts.filter((draft) => draft.status !== "sent");
  const sent = drafts.filter((draft) => draft.status === "sent");
  // Chosen once: if this followed the list, sending a draft would put the next one, and its Send button, under the pointer.
  const [first] = useState(waiting[0]?.id);
  const current = drafts.find((draft) => draft.id === (selected ?? first));
  if (drafts.length === 0) return <div className="flex h-full"><EmptyState icon="icon-[solar--pen-new-square-linear]" title={t("drafts.empty")} /></div>;
  const row = (draft: MailDraft) => {
    const { name, address } = nameIn(draft.to[0] ?? draft.cc[0] ?? "—");
    return (
      <ListRow
        key={draft.id}
        leading={<SenderAvatar name={name ?? address} address={address} />}
        title={name ?? address}
        time={formatMailTime(draft.sentAt ?? draft.updatedAt, locale)}
        selected={draft.id === current?.id}
        onSelect={() => onSelect(draft.id)}
        detail={(
          <>
            {draft.error || draft.rejected ? <span aria-hidden="true" className="icon-[solar--danger-circle-linear] size-3.5 shrink-0 text-destructive" /> : null}
            <span className="min-w-0 flex-1 truncate">{draft.subject || t("mail.noSubject")}</span>
          </>
        )}
      />
    );
  };
  return (
    <SplitPane
      label={t("tab.drafts")}
      list={(
        <ScrollFade className="min-h-0 flex-1 overflow-y-auto">
          {waiting.length > 0 ? <ListGroup title={t("drafts.waiting")}>{waiting.map(row)}</ListGroup> : null}
          {sent.length > 0 ? <ListGroup title={t("drafts.sent")}>{sent.map(row)}</ListGroup> : null}
        </ScrollFade>
      )}
    >
      {current ? <DraftItem key={current.id} center={center} draft={current} fill /> : <EmptyState icon="icon-[solar--pen-new-square-linear]" title={t("drafts.select")} />}
    </SplitPane>
  );
}

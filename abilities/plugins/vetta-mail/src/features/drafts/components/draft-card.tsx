import { useTranslation, type PluginCardProps } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { MailCenter } from "../../../domain/mail-center";
import { useMailCenter } from "../../../shared/use-mail-center";
import { DraftItem } from "./draft-item";

/** The draft under the assistant's message. It always shows the stored draft, never a copy from the conversation. */
export function DraftCard({ center, descriptor }: PluginCardProps & { center: MailCenter }): ReactElement | null {
  const { t } = useTranslation();
  const { drafts } = useMailCenter(center);
  const { draftId } = (descriptor.payload ?? {}) as { draftId?: string };
  if (!drafts) return null;
  const draft = drafts.find((candidate) => candidate.id === draftId);
  return (
    <div className="overflow-hidden rounded-xl bg-card">
      {draft ? <DraftItem center={center} draft={draft} /> : <p className="px-4 py-3 text-[12px] text-muted-foreground">{t("draft.gone")}</p>}
    </div>
  );
}

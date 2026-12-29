import { useState } from "react";
import { DraftConflictError, type MailDraft } from "../../../domain/draft-store";
import type { MailCenter } from "../../../domain/mail-center";
import { invalidRecipients, splitRecipients } from "../../../domain/recipients";

export interface DraftFields {
  to: string;
  cc: string;
  subject: string;
  text: string;
}

export function toFields(draft: MailDraft): DraftFields {
  return { to: draft.to.join(", "), cc: draft.cc.join(", "), subject: draft.subject, text: draft.text };
}

/** Editing, sending and discarding one draft. */
export function useDraftActions(center: MailCenter, draft: MailDraft) {
  const [fields, setFields] = useState<DraftFields>();
  const [problem, setProblem] = useState<string>();
  const run = async (action: () => Promise<void>) => {
    setProblem(undefined);
    try {
      await action();
    } catch (error) {
      // A failed send is already written on the draft itself.
      if (error instanceof DraftConflictError) setProblem(center.t(`draft.conflict.${error.reason}`));
      else if (!center.getState().drafts?.find((candidate) => candidate.id === draft.id)?.error) center.reportError("draft.actionFailed", error);
    }
  };
  return {
    fields, problem,
    edit: () => setFields(toFields(draft)),
    change: (changes: Partial<DraftFields>) => setFields((current) => (current ? { ...current, ...changes } : current)),
    cancel: () => { setFields(undefined); setProblem(undefined); },
    save: () => run(async () => {
      if (!fields) return;
      const to = splitRecipients(fields.to);
      const cc = splitRecipients(fields.cc);
      const invalid = invalidRecipients([...to, ...cc]);
      if (invalid.length > 0) return setProblem(center.t("draft.invalidRecipients", { list: invalid.join(", ") }));
      await center.drafts.edit(draft.id, { to, cc, subject: fields.subject.trim(), text: fields.text });
      setFields(undefined);
    }),
    send: () => run(async () => { await center.sendDraft(draft.id, draft.revision); }),
    discard: () => run(() => center.drafts.remove(draft.id))
  };
}

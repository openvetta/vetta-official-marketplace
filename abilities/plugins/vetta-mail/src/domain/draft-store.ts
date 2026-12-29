import type { PluginStorageApi } from "@vetta-org/plugin-sdk";
import { z } from "zod";
import { SerialFile } from "./serial-file";

const MAX_KEPT = 200;

const draftSchema = z.object({
  id: z.string().min(1),
  /** Goes up with every edit. Sending names the revision the user was looking at. */
  revision: z.number().int().min(1),
  accountId: z.string().min(1),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string(),
  text: z.string(),
  inReplyTo: z.string().optional(),
  references: z.array(z.string()).optional(),
  status: z.enum(["draft", "sending", "sent"]),
  /** Why the last attempt to send failed. The draft can still be edited and sent. */
  error: z.string().optional(),
  /** Some recipients were refused although the mail went out. */
  rejected: z.array(z.string()).optional(),
  updatedAt: z.string(),
  sentAt: z.string().optional()
});
export type MailDraft = z.infer<typeof draftSchema>;
export type DraftContent = Pick<MailDraft, "accountId" | "to" | "cc" | "subject" | "text" | "inReplyTo" | "references">;

export class DraftConflictError extends Error {
  constructor(readonly reason: "missing" | "not_editable" | "changed") {
    super(`Draft cannot be used: ${reason}`);
    this.name = "DraftConflictError";
  }
}

export class DraftStore {
  private readonly file: SerialFile<MailDraft[]>;
  readonly onChange: SerialFile<MailDraft[]>["onChange"];

  constructor(storage: PluginStorageApi) {
    this.file = new SerialFile(storage, "drafts.json", z.array(draftSchema), []);
    this.onChange = this.file.onChange.bind(this.file);
  }

  list(): Promise<MailDraft[]> {
    return this.file.read();
  }

  create(content: DraftContent): Promise<MailDraft> {
    return this.file.update((drafts) => {
      const draft: MailDraft = { ...content, id: crypto.randomUUID(), revision: 1, status: "draft", updatedAt: new Date().toISOString() };
      return { next: [draft, ...drafts].slice(0, MAX_KEPT), result: draft };
    });
  }

  edit(id: string, changes: Partial<Pick<MailDraft, "to" | "cc" | "subject" | "text">>): Promise<MailDraft> {
    return this.change(id, (draft) => {
      if (draft.status !== "draft") throw new DraftConflictError("not_editable");
      return { ...draft, ...changes, error: undefined, revision: draft.revision + 1 };
    });
  }

  /** Claims the draft for sending. Fails when it is not the text the user approved, or is already on its way. */
  beginSending(id: string, revision: number): Promise<MailDraft> {
    return this.change(id, (draft) => {
      if (draft.status !== "draft") throw new DraftConflictError("not_editable");
      if (draft.revision !== revision) throw new DraftConflictError("changed");
      return { ...draft, status: "sending", error: undefined };
    });
  }

  finishSending(id: string, outcome: { rejected: string[] } | { error: string }): Promise<MailDraft> {
    return this.change(id, (draft) => ("error" in outcome
      ? { ...draft, status: "draft", error: outcome.error }
      : { ...draft, status: "sent", sentAt: new Date().toISOString(), ...(outcome.rejected.length > 0 ? { rejected: outcome.rejected } : {}) }));
  }

  /** Vetta quit while a mail was going out. Whether it arrived is unknown, so the user has to look before sending again. */
  recoverInterrupted(message: string): Promise<void> {
    return this.file.update((drafts) => ({ next: drafts.map((draft) => (draft.status === "sending" ? { ...draft, status: "draft" as const, error: message } : draft)), result: undefined }));
  }

  remove(id: string): Promise<void> {
    return this.file.update((drafts) => ({ next: drafts.filter((draft) => draft.id !== id), result: undefined }));
  }

  private change(id: string, apply: (draft: MailDraft) => MailDraft): Promise<MailDraft> {
    return this.file.update((drafts) => {
      const current = drafts.find((draft) => draft.id === id);
      if (!current) throw new DraftConflictError("missing");
      const next = { ...apply(current), updatedAt: new Date().toISOString() };
      return { next: drafts.map((draft) => (draft.id === id ? next : draft)), result: next };
    });
  }
}

import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { MailCenter } from "../domain/mail-center";
import { formatAddress } from "../domain/recipients";
import { toLocalIso } from "../shared/formatters/local-time";
import { UNTRUSTED_NOTE } from "./account-selection";

const MAX_MESSAGES = 10;
const MAX_TOTAL_CHARS = 60_000;

export function createMailReadTool(center: MailCenter): PluginAgentToolRegistration<{ ids: string[] }> {
  return {
    id: "mail-read",
    name: "mail_read",
    label: "%tool.read.label%",
    description: "Read the text of up to 10 messages by the ids mail_search returned. Attachments are listed by name and size but cannot be opened. The messages stay unread in the mailbox. A message often quotes earlier ones: check who wrote which part, using ownAddress for the user's own words, before saying who said what.",
    parameters: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: MAX_MESSAGES, description: "Message ids from mail_search." } },
      required: ["ids"],
      additionalProperties: false
    },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 280_000,
    handler: async ({ trigger }) => {
      const ids = [...new Set(trigger.input.ids)].slice(0, MAX_MESSAGES);
      const accounts = new Map((await center.accounts.list()).map((account) => [account.id, account.email]));
      await center.ready();
      const share = Math.floor(MAX_TOTAL_CHARS / Math.max(1, ids.length));
      const messages: unknown[] = [];
      // One after another: they share a connection, and a mailbox can only have one folder open at a time.
      for (const id of ids) {
        try {
          const message = await center.client.read(id);
          messages.push({
            id,
            ownAddress: accounts.get(message.accountId),
            from: message.from.map(formatAddress).join(", "),
            to: message.to.map(formatAddress).join(", "),
            ...(message.cc.length > 0 ? { cc: message.cc.map(formatAddress).join(", ") } : {}),
            subject: message.subject,
            date: toLocalIso(message.date),
            text: message.text.slice(0, share),
            ...(message.textTruncated || message.text.length > share ? { truncated: true } : {}),
            ...(message.attachments.length > 0 ? { attachments: message.attachments } : {})
          });
        } catch (error) {
          messages.push({ id, error: center.explain(error) });
        }
      }
      return { messages, note: UNTRUSTED_NOTE };
    }
  };
}

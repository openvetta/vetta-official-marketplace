import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { MailSearchRequest } from "../../service/src/contract";
import type { MailCenter } from "../domain/mail-center";
import { formatAddress } from "../domain/recipients";
import { toLocalIso } from "../shared/formatters/local-time";
import { selectAccounts, UNTRUSTED_NOTE } from "./account-selection";

type SearchInput = Omit<MailSearchRequest, "accountId"> & { account?: string };

export function createMailSearchTool(center: MailCenter): PluginAgentToolRegistration<SearchInput> {
  return {
    id: "mail-search",
    name: "mail_search",
    label: "%tool.search.label%",
    description: "Search the user's mailbox and list matching mail, newest first: sender, subject, time, unread state and an id. Without filters it lists the latest inbox mail. It returns no message text; read a message with mail_read before saying what it is about. Reading never marks mail as read.",
    parameters: {
      type: "object",
      properties: {
        account: { type: "string", description: "Email address of the account to search. Omit to search all connected accounts." },
        folder: { type: "string", description: "Folder path, or one of: inbox, sent, drafts, archive, junk, trash, all. Default inbox. \"all\" covers archived mail on Gmail and means the inbox elsewhere." },
        query: { type: "string", description: "Words to find anywhere in the message. On Gmail this also accepts Gmail search operators such as has:attachment." },
        from: { type: "string", description: "Sender name or address, or part of it." },
        to: { type: "string", description: "Recipient name or address, or part of it." },
        subject: { type: "string", description: "Words in the subject." },
        since: { type: "string", description: "Only mail on or after this date, YYYY-MM-DD." },
        before: { type: "string", description: "Only mail before this date, YYYY-MM-DD. The day itself is not included." },
        unread: { type: "boolean", description: "true for unread only, false for read only." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Most results per account. Default 20." }
      },
      additionalProperties: false
    },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 100_000,
    handler: async ({ trigger }) => {
      const { account, ...filters } = trigger.input;
      const accounts = await selectAccounts(center, account);
      await center.ready();
      const results = await Promise.all(accounts.map(async ({ id, email }) => {
        try {
          const found = await center.client.search({ ...filters, accountId: id });
          return {
            account: email,
            folder: found.folder,
            totalMatches: found.total,
            messages: found.messages.map((message) => ({
              id: message.id,
              from: message.from.map(formatAddress).join(", "),
              to: message.to.map(formatAddress).join(", "),
              subject: message.subject,
              date: toLocalIso(message.date),
              unread: message.unread,
              hasAttachments: message.hasAttachments
            }))
          };
        } catch (error) {
          return { account: email, error: center.explain(error) };
        }
      }));
      const failed = results.filter((result) => "error" in result);
      // One broken account should not hide the others, but if nothing worked the call itself failed.
      if (failed.length === results.length) throw new Error(failed.map((result) => `${result.account}: ${result.error}`).join("\n"));
      return { results, note: UNTRUSTED_NOTE };
    }
  };
}

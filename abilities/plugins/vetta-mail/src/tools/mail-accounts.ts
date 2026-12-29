import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { MailCenter } from "../domain/mail-center";
import { selectAccounts } from "./account-selection";

export function createMailAccountsTool(center: MailCenter): PluginAgentToolRegistration<{ account?: string }> {
  return {
    id: "mail-accounts",
    name: "mail_accounts",
    label: "%tool.accounts.label%",
    description: "List the user's connected mail accounts with their connection state and folders. Use it when you need to know which mailbox to use or what a folder is called. Searching the inbox does not need it.",
    parameters: { type: "object", properties: { account: { type: "string", description: "Email address of one account. Omit for all." } }, additionalProperties: false },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 100_000,
    handler: async ({ trigger }) => {
      const accounts = await selectAccounts(center, trigger.input.account);
      await center.ready();
      return {
        accounts: await Promise.all(accounts.map(async ({ id, email }) => {
          try {
            const folders = await center.client.folders(id);
            return { email, state: "connected", folders: folders.map(({ path, role }) => ({ path, ...(role ? { role } : {}) })) };
          } catch (error) {
            return { email, state: "error", error: center.explain(error) };
          }
        }))
      };
    }
  };
}

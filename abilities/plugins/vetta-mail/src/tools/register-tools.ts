import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { MailCenter } from "../domain/mail-center";
import { createMailAccountsTool } from "./mail-accounts";
import { createMailDraftTool } from "./mail-draft";
import { createMailReadTool } from "./mail-read";
import { createMailSearchTool } from "./mail-search";

/** There is deliberately no tool that sends: the model writes drafts, the user sends them. */
export function registerMailTools(ctx: PluginContext, center: MailCenter): Disposable[] {
  return [
    ctx.agent.registerTool(createMailAccountsTool(center)),
    ctx.agent.registerTool(createMailSearchTool(center)),
    ctx.agent.registerTool(createMailReadTool(center)),
    ctx.agent.registerTool(createMailDraftTool(center))
  ];
}

import type { PluginAgentToolRegistration, PluginContext, PluginJsonSchema } from "@vetta-org/plugin-sdk";
import { readPptDeck } from "../domain/deck-store";
import { failPptTool, requirePptToolCwd } from "./tool-errors";
import { PPT_TOOL_SCOPE_USE } from "./tool-scope";

export interface PptReadInput {
	path: string;
}

const readParameters: PluginJsonSchema = {
	type: "object",
	properties: {
		path: {
			type: "string",
			description: "要读取的 .pptx（或 .deck.json）路径。",
		},
	},
	required: ["path"],
	additionalProperties: false,
};

export function createPptReadTool(ctx: PluginContext): PluginAgentToolRegistration<PptReadInput> {
	return {
		id: "ppt_read",
		name: "ppt_read",
		label: "%tool.read.label%",
		description:
			"Read a presentation into the PPT Deck standard: returns the deck JSON plus a per-slide outline. Prefers the <name>.deck.json sidecar; otherwise imports the text layer of the .pptx (no layout, images or animation). " +
			"Use when the user asks what a .pptx contains, wants it summarized, quoted, reviewed, or translated into another deck. " +
			"Do NOT use for PDF/Word/Excel files, and do not use it merely because a file exists.",
		parameters: readParameters,
		scope_use: PPT_TOOL_SCOPE_USE,
		timeoutMs: 60_000,
		handler: async ({ session, host, trigger }) => {
			const cwd = requirePptToolCwd(session);
			try {
				const source = await readPptDeck(host.fs, { path: trigger.input.path, cwd });
				return {
					ok: true,
					path: source.pptxPath,
					specPath: source.kind === "sidecar" ? source.specPath : undefined,
					source: source.kind,
					deck: source.deck,
					outline: source.outline,
					...(source.warnings.length > 0 ? { warnings: source.warnings } : {}),
				};
			} catch (error) {
				return failPptTool(ctx, "tool.read.failed", error);
			}
		},
	};
}

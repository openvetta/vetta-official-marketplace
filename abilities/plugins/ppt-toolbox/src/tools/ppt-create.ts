import type { PluginAgentToolRegistration, PluginContext, PluginJsonSchema } from "@vetta-org/plugin-sdk";
import { deckOutline, validatePptDeck } from "../domain/deck";
import { writePptDeck } from "../domain/deck-store";
import { pptxPathFor, resolvePptPath } from "../domain/files";
import { announcePptToolboxRefresh } from "../shared/events/ppt-toolbox-refresh";
import { failPptTool, requirePptToolCwd } from "./tool-errors";
import { PPT_TOOL_SCOPE_USE } from "./tool-scope";

export interface PptCreateInput {
	path: string;
	deck: unknown;
	overwrite?: boolean;
}

const DECK_STANDARD_HINT =
	"Deck 对象（ppt-deck/v1）：{ title, subtitle?, footer?, pageNumbers?, size?: '16:9'|'4:3', " +
	"theme?: 'ember'|'graphite'|'ocean'|'forest'|'plum'|'sand'|'midnight' 或覆写对象 { base?, accent?, background?, ink?, ... }, slides: PptSlide[] }。" +
	"PptSlide.layout 取 cover / section / bullets / columns / quote / table / image / closing / stats / process / cards / split / chart / gallery，字段见 ppt-authoring Skill。";

const deckSchema: PluginJsonSchema = {
	type: "object",
	description: DECK_STANDARD_HINT,
	additionalProperties: true,
};

const createParameters: PluginJsonSchema = {
	type: "object",
	properties: {
		path: {
			type: "string",
			description: "输出路径，以 .pptx 结尾；相对路径按当前会话工作目录解析。",
		},
		deck: deckSchema,
		overwrite: {
			type: "boolean",
			description: "目标已存在时是否覆盖。缺省 false：保护用户已有文件。",
		},
	},
	required: ["path", "deck"],
	additionalProperties: false,
};

export function createPptCreateTool(ctx: PluginContext): PluginAgentToolRegistration<PptCreateInput> {
	return {
		id: "ppt_create",
		name: "ppt_create",
		label: "%tool.create.label%",
		description:
			"Create a PowerPoint (.pptx) from the PPT Deck standard (ppt-deck/v1) and write a matching <name>.deck.json beside it; the deck file is the editable source of truth for later edits. " +
			"Use when the user asks for a new slide deck, presentation, report, or 演示文稿/PPT, or asks to turn an outline into slides. " +
			"Do NOT use for editing an existing .pptx (use ppt_edit), for Word/Excel/PDF deliverables, or for a single image.",
		parameters: createParameters,
		scope_use: PPT_TOOL_SCOPE_USE,
		timeoutMs: 120_000,
		handler: async ({ session, host, trigger }) => {
			const input = trigger.input;
			const cwd = requirePptToolCwd(session);
			try {
				const validation = validatePptDeck(input.deck);
				if (!validation.ok) {
					throw new Error(
						`Deck 不符合标准：${validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join("；")}`,
					);
				}
				const pptxPath = pptxPathFor(resolvePptPath(cwd, input.path));
				if (!input.overwrite) {
					const existing = await host.fs.stat(pptxPath);
					if (existing) {
						throw new Error(`${input.path} 已存在；确认要覆盖时传 overwrite: true`);
					}
				}
				const written = await writePptDeck(host.fs, { pptxPath, deck: validation.deck, cwd });
				ctx.ui.notify({
					message: ctx.i18n.t("tool.create.success", { name: input.path, slides: written.slides }),
					variant: "success",
					durationMs: 3000,
				});
				announcePptToolboxRefresh();
				return {
					ok: true,
					path: written.pptxPath,
					specPath: written.specPath,
					slides: written.slides,
					bytes: written.bytes,
					outline: deckOutline(validation.deck),
					...(written.warnings.length > 0 ? { warnings: written.warnings } : {}),
				};
			} catch (error) {
				return failPptTool(ctx, "tool.create.failed", error);
			}
		},
	};
}

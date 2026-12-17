import type { PluginContext } from "@vetta-org/plugin-sdk";

export function describePptToolError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 工具失败的可观察行为：Toast 文案走 i18n 并带上原始 error；抛给模型的错误保留原始原因，
 * 便于它按字段路径修正后重试。
 */
export function failPptTool(ctx: PluginContext, labelKey: string, error: unknown): never {
	const message = describePptToolError(error);
	ctx.ui.notify({ message: ctx.i18n.t(labelKey), error });
	throw new Error(message);
}

export function requirePptToolCwd(session: { cwd?: string | null }): string {
	const cwd = session.cwd?.trim();
	if (!cwd) throw new Error("The current conversation has no working directory; use PPT Toolbox in a project conversation.");
	return cwd;
}

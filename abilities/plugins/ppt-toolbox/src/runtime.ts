import type { PluginContext, PluginFsApi, PluginNotifyOptions } from "@vetta-org/plugin-sdk";

/**
 * 视图组件拿不到 `ctx`，由 `activate` 在这里注入所需的宿主能力。
 * 这里只做宿主 API 的窄适配，不放业务逻辑；测试注入同形的 fake。
 */
export interface PptToolboxRuntime {
	readonly fs: PluginFsApi;
	notify(options: PluginNotifyOptions): void;
}

let current: PptToolboxRuntime | null = null;

export function setPptToolboxRuntime(next: PptToolboxRuntime | null): void {
	current = next;
}

export function getPptToolboxRuntime(): PptToolboxRuntime | null {
	return current;
}

/** 只清掉本实例注入的 runtime：热更新交错时旧实例的清理不能误删新实例。 */
export function clearPptToolboxRuntime(runtime: PptToolboxRuntime): void {
	if (current === runtime) current = null;
}

export function createPptToolboxRuntime(ctx: PluginContext): PptToolboxRuntime {
	return {
		fs: ctx.fs,
		notify: (options) => ctx.ui.notify(options),
	};
}

import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import { createPptCreateTool } from "./ppt-create";
import { createPptEditTool } from "./ppt-edit";
import { createPptReadTool } from "./ppt-read";

/** 统一装配三个 Agent 工具，并返回一次性释放全部注册的句柄。 */
export function registerPptTools(ctx: PluginContext): Disposable {
	const registrations = [
		ctx.agent.registerTool(createPptCreateTool(ctx)),
		ctx.agent.registerTool(createPptReadTool(ctx)),
		ctx.agent.registerTool(createPptEditTool(ctx)),
	];
	return {
		dispose() {
			for (const registration of registrations) registration.dispose();
		},
	};
}

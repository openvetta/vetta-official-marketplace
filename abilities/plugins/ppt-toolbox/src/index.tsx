import { definePlugin } from "@vetta-org/plugin-sdk";
import "./style.css";
import { PptToolboxView } from "./features/ppt-toolbox/components/ppt-toolbox-view";
import { clearPptToolboxRuntime, createPptToolboxRuntime, setPptToolboxRuntime } from "./runtime";
import { registerPptTools } from "./tools/register-tools";

export default definePlugin({
	activate(ctx) {
		// 视图组件拿不到 ctx：装配期把宿主能力注入窄适配器，组件只读这一个入口。
		const runtime = createPptToolboxRuntime(ctx);
		setPptToolboxRuntime(runtime);
		const tools = registerPptTools(ctx);
		const view = ctx.ui.registerWorkspaceView({
			id: "deckboard",
			label: "%view.label%",
			description: "%view.description%",
			// 插件自带的是彩色徽标，不跟着主题色 mask 成单色块。
			iconTint: false,
			component: PptToolboxView,
		});
		return () => {
			tools.dispose();
			view.dispose();
			clearPptToolboxRuntime(runtime);
		};
	},
});

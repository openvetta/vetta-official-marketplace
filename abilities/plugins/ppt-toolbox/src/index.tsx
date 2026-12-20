import { definePlugin } from "@vetta-org/plugin-sdk";

/**
 * PPT Toolkit 是 Skill 型插件：创建/编辑/动画/渲染逻辑全部在
 * agent/skills/ppt-authoring/scripts 的 Python 工具链里。宿主侧不再注册旧版
 * JSON 工具与工作区视图；此入口只满足插件清单的模块要求，保持零依赖、零副作用。
 */
export default definePlugin({
	activate() {},
});

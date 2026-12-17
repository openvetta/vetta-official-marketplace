import type {
	Disposable,
	PluginAgentToolRegistration,
	PluginContext,
	PluginWorkspaceViewContribution,
} from "@vetta-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import plugin from "../src/index";
import { createPptToolboxRuntime, getPptToolboxRuntime } from "../src/runtime";

function createHost() {
	const tools: PluginAgentToolRegistration[] = [];
	const views: PluginWorkspaceViewContribution[] = [];
	const disposed: string[] = [];
	const fs = {
		stat: async () => null,
		readFile: async () => ({ content: "", encoding: "utf8" as const }),
		readBinaryFile: async () => ({ data: "", mimeType: "image/png", size: 0 }),
		writeFile: async () => {},
		listFilesRecursive: async () => [],
	};
	const ctx = {
		fs,
		i18n: { locale: "en", t: (key: string) => key },
		agent: {
			registerTool: (tool: PluginAgentToolRegistration): Disposable => {
				tools.push(tool);
				return { dispose: () => disposed.push(`tool:${tool.name}`) };
			},
		},
		ui: {
			notify: vi.fn(),
			registerWorkspaceView: (view: PluginWorkspaceViewContribution): Disposable => {
				views.push(view);
				return { dispose: () => disposed.push(`view:${view.id}`) };
			},
		},
	} as unknown as PluginContext;
	return { ctx, fs, tools, views, disposed };
}

describe("插件装配", () => {
	it("激活时注册三个工具与工作区视图，并注入与宿主断开时的 runtime", () => {
		const host = createHost();
		const cleanup = plugin.activate(host.ctx) as () => void;
		expect(typeof cleanup).toBe("function");
		expect(host.tools.map((tool) => tool.id)).toEqual(["ppt_create", "ppt_read", "ppt_edit"]);
		expect(host.views).toHaveLength(1);
		expect(host.views[0]).toMatchObject({
			id: "deckboard",
			label: "%view.label%",
			description: "%view.description%",
			iconTint: false,
		});
		const runtime = getPptToolboxRuntime();
		expect(runtime).not.toBeNull();
		expect(runtime?.fs).toBe(host.fs);
	});

	it("清理时注销工具与视图，并清掉本实例的 runtime", () => {
		const host = createHost();
		const cleanup = plugin.activate(host.ctx) as () => void;
		expect(getPptToolboxRuntime()).not.toBeNull();

		cleanup();
		expect(host.disposed).toEqual(["tool:ppt_create", "tool:ppt_read", "tool:ppt_edit", "view:deckboard"]);
		expect(getPptToolboxRuntime()).toBeNull();
	});

	it("重叠激活时旧实例的清理不会清掉新实例的 runtime", () => {
		const first = createHost();
		const second = createHost();
		const cleanupFirst = plugin.activate(first.ctx) as () => void;
		plugin.activate(second.ctx);
		const current = getPptToolboxRuntime();

		cleanupFirst();
		expect(getPptToolboxRuntime()).toBe(current);
		expect(current?.fs).toBe(second.fs);
	});
});

describe("PptToolboxRuntime", () => {
	it("notify 把原始 error 一并交给宿主 toast", () => {
		const host = createHost();
		const runtime = createPptToolboxRuntime(host.ctx);
		const cause = new Error("boom");
		runtime.notify({ message: "Could not scan", error: cause });
		expect(host.ctx.ui.notify).toHaveBeenCalledWith({ message: "Could not scan", error: cause });
	});
});

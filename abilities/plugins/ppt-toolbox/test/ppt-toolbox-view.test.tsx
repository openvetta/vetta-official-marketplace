import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryFs, type MemoryFile } from "./memory-fs";
import { PPT_TOOLBOX_REFRESH_EVENT } from "../src/shared/events/ppt-toolbox-refresh";

const conversation = { cwd: "/work/deck" as string | null, isStreaming: false, id: "s1" };
const translate = (key: string, params?: Record<string, string | number>): string => {
	if (!params) return key;
	return Object.entries(params).reduce(
		(text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
		key,
	);
};
// t 保持稳定身份：真实插件的 useTranslation 用 useCallback 稳定 t，mock 也要一致。
const translation = { t: translate, locale: "en" };

vi.mock("@vetta-org/plugin-sdk", () => ({
	useActiveConversation: () => conversation,
	useTranslation: () => translation,
}));

const { PptToolboxView } = await import("../src/features/ppt-toolbox/components/ppt-toolbox-view");
const { setPptToolboxRuntime } = await import("../src/runtime");

const deck = {
	title: "季度复盘",
	theme: "ocean",
	slides: [
		{ layout: "cover", title: "封面", subtitle: "2026 Q4" },
		{ layout: "bullets", title: "三件事", bullets: ["发布 0.6", "留存提升"] },
	],
};

function deckFiles(prefix: string): Record<string, MemoryFile> {
	return {
		[`${prefix}/季度复盘.pptx`]: { base64: "AAAA" },
		[`${prefix}/季度复盘.deck.json`]: { text: JSON.stringify(deck) },
		[`${prefix}/notes.md`]: { text: "# 不是演示文稿" },
	};
}

beforeEach(() => {
	conversation.cwd = "/work/deck";
});

afterEach(() => {
	cleanup();
	setPptToolboxRuntime(null);
});

describe("PPT 工具箱视图", () => {
	it("只列出 .pptx，选中后显示大纲与逐页预览", async () => {
		const { fs } = createMemoryFs(deckFiles("/work/deck"));
		setPptToolboxRuntime({ fs, notify: vi.fn() });
		render(<PptToolboxView />);

		const row = await screen.findByText("季度复盘.pptx");
		expect(screen.queryByText("notes.md")).toBeNull();
		expect(screen.queryByText("季度复盘.deck.json")).toBeNull();

		fireEvent.click(row);
		expect(await screen.findByText("季度复盘")).toBeTruthy();
		expect(screen.getByText("1. [cover] 封面")).toBeTruthy();
		expect(screen.getByText("2. [bullets] 三件事 · 2 条")).toBeTruthy();
		// 每张幻灯片卡片都渲染版式标签与正文内容。
		expect(screen.getByText("layout.cover")).toBeTruthy();
		expect(screen.getByText("layout.bullets")).toBeTruthy();
		expect(screen.getByText(/发布 0\.6/)).toBeTruthy();
	});

	it("没有活动会话时提示先打开项目，不读取目录", async () => {
		conversation.cwd = null;
		const { fs } = createMemoryFs(deckFiles("/work/deck"));
		const list = vi.spyOn(fs, "listFilesRecursive");
		setPptToolboxRuntime({ fs, notify: vi.fn() });
		render(<PptToolboxView />);

		expect(await screen.findByText("view.noProject.title")).toBeTruthy();
		expect(list).not.toHaveBeenCalled();
	});

	it("空项目给出引导文案", async () => {
		const { fs } = createMemoryFs();
		setPptToolboxRuntime({ fs, notify: vi.fn() });
		render(<PptToolboxView />);

		expect(await screen.findByText("view.empty.title")).toBeTruthy();
	});

	it("扫描失败时展示错误，并把原始 error 交给宿主 toast", async () => {
		const failure = new Error("EACCES: denied");
		const { fs } = createMemoryFs();
		vi.spyOn(fs, "listFilesRecursive").mockRejectedValue(failure);
		const notify = vi.fn();
		setPptToolboxRuntime({ fs, notify });
		render(<PptToolboxView />);

		expect(await screen.findByText("EACCES: denied")).toBeTruthy();
		expect(notify).toHaveBeenCalledWith({ message: "view.error.scan", error: failure });
	});

	it("读取报错的 sidecar 时展示具体原因并上报宿主", async () => {
		const { fs } = createMemoryFs({
			"/work/deck/broken.pptx": { base64: "AAAA" },
			"/work/deck/broken.deck.json": { text: "{not-json" },
		});
		const notify = vi.fn();
		setPptToolboxRuntime({ fs, notify });
		render(<PptToolboxView />);

		fireEvent.click(await screen.findByText("broken.pptx"));
		expect(await screen.findByText(/不是合法 JSON/)).toBeTruthy();
		expect(notify).toHaveBeenCalledWith({ message: "view.error.read", error: expect.any(Error) });
	});

	it("工具写完文件派发刷新事件后，新文件出现在列表里", async () => {
		const source = createMemoryFs();
		setPptToolboxRuntime({ fs: source.fs, notify: vi.fn() });
		render(<PptToolboxView />);
		expect(await screen.findByText("view.empty.title")).toBeTruthy();

		for (const [path, file] of Object.entries(deckFiles("/work/deck"))) {
			source.files.set(path, file);
		}
		window.dispatchEvent(new Event(PPT_TOOLBOX_REFRESH_EVENT));
		expect(await screen.findByText("季度复盘.pptx")).toBeTruthy();
		await waitFor(() => expect(screen.queryByText("view.empty.title")).toBeNull());
	});
});

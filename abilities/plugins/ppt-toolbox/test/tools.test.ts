import type { PluginAgentToolRegistration, PluginContext } from "@vetta-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base64ToBytes, bytesToBase64, deckSidecarPath, pptxPathFor, resolvePptPath } from "../src/domain/files";
import { createMemoryFs } from "./memory-fs";
import { registerPptTools } from "../src/tools/register-tools";

const sampleDeck = {
	title: "季度复盘",
	theme: "ocean",
	slides: [
		{ layout: "cover", title: "季度复盘", subtitle: "2026 Q4" },
		{ layout: "bullets", title: "三件事", bullets: ["发布 0.6", "留存提升"] },
	],
};

describe("ppt toolbox tools", () => {
	const registrations = new Map<string, PluginAgentToolRegistration<unknown>>();
	const notifications: { error?: unknown; message: string }[] = [];
	let memory = createMemoryFs();
	const ctx = {
		agent: {
			registerTool: (registration: PluginAgentToolRegistration<unknown>) => {
				registrations.set(registration.id, registration);
				return { dispose() {} };
			},
		},
		ui: { notify: (options: { error?: unknown; message: string }) => notifications.push(options) },
		i18n: {
			locale: "en",
			t: (key: string, params?: Record<string, string | number>) =>
				params ? `${key}:${JSON.stringify(params)}` : key,
		},
	} as unknown as PluginContext;

	beforeEach(() => {
		registrations.clear();
		notifications.length = 0;
		memory = createMemoryFs();
		registerPptTools(ctx);
	});

	function invoke<TInput>(id: string, input: TInput, cwd = "/work/project") {
		const registration = registrations.get(id) as PluginAgentToolRegistration<TInput> | undefined;
		if (!registration) throw new Error(`tool was not registered: ${id}`);
		return registration.handler({
			session: { id: "s1", cwd },
			host: { fs: memory.fs },
			trigger: { kind: "tool-call", timestamp: 0, toolCallId: "t", toolId: id, toolName: id, input },
		} as never) as Promise<Record<string, unknown>>;
	}

	it("declares a scope and a Do NOT segment so the model knows when to route elsewhere", () => {
		for (const id of ["ppt_create", "ppt_read", "ppt_edit"]) {
			const registration = registrations.get(id);
			expect(registration?.scope_use).toEqual(["conversation", "project", "cli"]);
			expect(registration?.description).toMatch(/\bDo NOT use\b/);
		}
		expect(registrations.get("ppt_create")?.description).toContain("ppt_edit");
	});

	it("create → read → edit round-trips through the standard and keeps the sidecar in sync", async () => {
		const created = await invoke("ppt_create", { path: "decks/review.pptx", deck: sampleDeck });
		expect(created).toMatchObject({ ok: true, path: "/work/project/decks/review.pptx", slides: 2 });
		expect(memory.files.get("/work/project/decks/review.pptx")?.base64).toBeTruthy();
		const specAfterCreate = memory.files.get("/work/project/decks/review.deck.json")?.text;
		expect(JSON.parse(specAfterCreate ?? "{}")).toMatchObject({ title: "季度复盘", theme: "ocean" });

		const read = await invoke("ppt_read", { path: "decks/review.pptx" });
		expect(read).toMatchObject({ ok: true, source: "sidecar" });
		expect(read.outline).toEqual(["1. [cover] 季度复盘", "2. [bullets] 三件事 · 2 条"]);

		const edited = await invoke("ppt_edit", {
			path: "decks/review.pptx",
			operations: [
				{ op: "set-title", title: "Q4 复盘（终版）" },
				{ op: "append-slide", slide: { layout: "closing", title: "谢谢" } },
			],
		});
		expect(edited).toMatchObject({ ok: true, slides: 3 });
		const specAfterEdit = JSON.parse(memory.files.get("/work/project/decks/review.deck.json")?.text ?? "{}");
		expect(specAfterEdit.title).toBe("Q4 复盘（终版）");
		expect(specAfterEdit.slides).toHaveLength(3);
	});

	it("refuses to overwrite by default and allows it only when asked", async () => {
		await invoke("ppt_create", { path: "a.pptx", deck: sampleDeck });
		const firstSpec = memory.files.get("/work/project/a.deck.json")?.text;
		await expect(invoke("ppt_create", { path: "a.pptx", deck: { ...sampleDeck, title: "别的" } })).rejects.toThrow(
			/already exists|已存在/,
		);
		expect(memory.files.get("/work/project/a.deck.json")?.text).toBe(firstSpec);
		const second = await invoke("ppt_create", { path: "a.pptx", deck: sampleDeck, overwrite: true });
		expect(second.ok).toBe(true);
	});

	it("surfaces field-level validation errors instead of writing a half deck", async () => {
		await expect(
			invoke("ppt_create", {
				path: "bad.pptx",
				deck: { title: "T", slides: [{ layout: "table", columns: ["A"], rows: [["1"]] }] },
			}),
		).rejects.toThrow(/slides\[0\]\.columns/);
		expect(memory.files.has("/work/project/bad.pptx")).toBe(false);
	});

	it("reports the failure to the user with the original error attached", async () => {
		await expect(invoke("ppt_read", { path: "missing.pptx" })).rejects.toThrow();
		expect(notifications).toHaveLength(1);
		expect(notifications[0]?.error).toBeInstanceOf(Error);
		expect(notifications[0]?.message).toBe("tool.read.failed");
	});

	it("refuses a lossy regenerate of a foreign PPTX until the user agrees", async () => {
		// 外部生成的 PPTX 没有 sidecar，编辑前必须先明确允许文本层重排。
		const foreign = await invoke("ppt_create", { path: "foreign.pptx", deck: sampleDeck });
		expect(foreign.ok).toBe(true);
		memory.files.delete("/work/project/foreign.deck.json");
		await expect(
			invoke("ppt_edit", {
				path: "foreign.pptx",
				operations: [{ op: "set-title", title: "改" }],
			}),
		).rejects.toThrow(/allowLossyImport/);
		const allowed = await invoke("ppt_edit", {
			path: "foreign.pptx",
			allowLossyImport: true,
			operations: [{ op: "set-title", title: "改" }],
		});
		expect(allowed).toMatchObject({ ok: true, lossy: true });
	});

	it("requires a working directory before touching the disk", async () => {
		await expect(invoke("ppt_create", { path: "x.pptx", deck: sampleDeck }, "")).rejects.toThrow(/working directory/);
	});

	it("creates and edits the extended standard, resolving images from the project and keeping the theme override", async () => {
		memory.files.set("/work/project/assets/pic.png", {
			base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
		});
		const deck = {
			title: "扩展版式",
			theme: { base: "ocean", accent: "#112233" },
			slides: [
				{ layout: "cover", title: "扩展版式" },
				{ layout: "image", title: "图", path: "assets/pic.png" },
				{ layout: "split", title: "图文", image: "assets/pic.png", bullets: ["甲", "乙"] },
				{ layout: "gallery", title: "图集", images: [{ path: "assets/pic.png" }, { path: "assets/pic.png", caption: "重复使用" }] },
				{ layout: "stats", title: "数据", items: [{ value: "1", label: "A" }, { value: "2", label: "B" }] },
				{ layout: "chart", title: "图", kind: "bar", categories: ["Q1", "Q2"], series: [{ name: "S", values: [1, 2] }] },
			],
		};
		const created = await invoke("ppt_create", { path: "ext.pptx", deck });
		expect(created).toMatchObject({ ok: true, slides: 6 });
		expect(created.warnings).toBeUndefined();
		const spec = JSON.parse(memory.files.get("/work/project/ext.deck.json")?.text ?? "{}");
		expect(spec.theme).toEqual({ base: "ocean", accent: "112233" });

		const edited = await invoke("ppt_edit", {
			path: "ext.pptx",
			operations: [
				{ op: "set-theme", theme: { base: "midnight" } },
				{ op: "replace-slide", index: 5, slide: { layout: "quote", quote: "结尾一句" } },
			],
		});
		expect(edited).toMatchObject({ ok: true, slides: 6 });
		const specAfter = JSON.parse(memory.files.get("/work/project/ext.deck.json")?.text ?? "{}");
		expect(specAfter.theme).toEqual({ base: "midnight" });
		expect(specAfter.slides[5]).toEqual({ layout: "quote", quote: "结尾一句" });
	});

	it("returns warnings instead of failing when a referenced image is missing", async () => {
		const created = await invoke("ppt_create", {
			path: "missing-image.pptx",
			deck: {
				title: "缺图",
				slides: [{ layout: "image", path: "assets/nope.png" }],
			},
		});
		expect(created.ok).toBe(true);
		expect(created.warnings).toEqual(["第 1 页引用的图片未找到：assets/nope.png"]);
	});
});

describe("ppt path conventions", () => {
	it("resolves relative paths against cwd and maps pptx ↔ sidecar", () => {
		expect(resolvePptPath("/work/project", "decks/a.pptx")).toBe("/work/project/decks/a.pptx");
		expect(resolvePptPath("/work/project/", "a.pptx")).toBe("/work/project/a.pptx");
		expect(resolvePptPath("/work/project", "/abs/a.pptx")).toBe("/abs/a.pptx");
		expect(resolvePptPath("/work/project", "C:\\x\\a.pptx")).toBe("C:/x/a.pptx");
		expect(deckSidecarPath("/a/b.pptx")).toBe("/a/b.deck.json");
		expect(pptxPathFor("/a/b.deck.json")).toBe("/a/b.pptx");
		expect(() => deckSidecarPath("/a/b.txt")).toThrow(/只支持 \.pptx/);
	});

	it("round-trips bytes through base64 in chunks", () => {
		const bytes = new Uint8Array(70_000);
		for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 251;
		expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
	});
});

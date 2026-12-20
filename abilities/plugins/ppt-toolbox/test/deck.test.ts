import { describe, expect, it } from "vitest";
import { deckOutline, validatePptDeck } from "../src/domain/deck";

describe("ppt-deck/v1 validation", () => {
	it("normalizes a minimal deck: default size, standard tag and trimmed text", () => {
		const result = validatePptDeck({
			title: "  季度复盘  ",
			slides: [{ layout: "cover", title: "季度复盘", subtitle: " 2026 Q4 " }],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.deck.standard).toBe("ppt-deck/v1");
		expect(result.deck.size).toBe("16:9");
		expect(result.deck.title).toBe("季度复盘");
		expect(result.deck.slides[0]).toEqual({
			layout: "cover",
			title: "季度复盘",
			subtitle: "2026 Q4",
		});
	});

	it("keeps bullet detail and level, and names the exact field that is wrong", () => {
		const result = validatePptDeck({
			title: "T",
			slides: [
				{
					layout: "bullets",
					title: "页标题",
					bullets: ["普通要点", { text: "带说明", detail: "证据", level: 1 }, { text: "越级", level: 3 }],
				},
			],
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.map((issue) => issue.path)).toContain("slides[0].bullets[2].level");
		const accepted = validatePptDeck({
			title: "T",
			slides: [
				{
					layout: "bullets",
					title: "页标题",
					bullets: ["普通要点", { text: "带说明", detail: "证据", level: 1 }],
				},
			],
		});
		expect(accepted.ok).toBe(true);
		if (!accepted.ok) return;
		expect(accepted.deck.slides[0]).toMatchObject({
			bullets: ["普通要点", { text: "带说明", detail: "证据", level: 1 }],
		});
	});

	it("rejects a table row whose width does not match the header", () => {
		const result = validatePptDeck({
			title: "T",
			slides: [
				{
					layout: "table",
					columns: ["指标", "本季"],
					rows: [["MAU", "12 万"], ["留存"]],
				},
			],
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues).toEqual([
			{ path: "slides[0].rows[1]", message: "列数 1 与表头 2 不一致" },
		]);
	});

	it("rejects an unknown theme and points at the supported palettes", () => {
		const result = validatePptDeck({
			title: "T",
			theme: "hotdog",
			slides: [{ layout: "cover", title: "封面" }],
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues[0]?.path).toBe("theme");
		expect(result.issues[0]?.message).toContain("ember");
	});

	it("does not accept an empty deck or an unknown layout", () => {
		expect(validatePptDeck({ title: "T", slides: [] }).ok).toBe(false);
		const unknownLayout = validatePptDeck({
			title: "T",
			slides: [{ layout: "poster", title: "海报" }],
		});
		expect(unknownLayout.ok).toBe(false);
		if (unknownLayout.ok) return;
		expect(unknownLayout.issues[0]?.path).toBe("slides[0].layout");
	});

	it("outline carries the layout and the payload the reader needs", () => {
		const outline = deckOutline({
			standard: "ppt-deck/v1",
			title: "T",
			slides: [
				{ layout: "cover", title: "封面" },
				{ layout: "bullets", title: "要点", bullets: ["甲", "乙"] },
				{ layout: "table", columns: ["A", "B"], rows: [["1", "2"]] },
				{ layout: "quote", quote: "一句话。" },
			],
		});
		expect(outline).toEqual([
			"1. [cover] 封面",
			"2. [bullets] 要点 · 2 条",
			"3. [table] A / B · 1 行",
			"4. [quote] 一句话。",
		]);
	});

	it("accepts a theme override object and rejects malformed colors or unknown keys", () => {
		const ok = validatePptDeck({
			title: "T",
			theme: { base: "ocean", accent: "#112233", font: "serif" },
			slides: [{ layout: "cover", title: "封面" }],
		});
		expect(ok.ok).toBe(true);
		if (!ok.ok) return;
		expect(ok.deck.theme).toEqual({ base: "ocean", accent: "112233", font: "serif" });

		const bad = validatePptDeck({
			title: "T",
			theme: { base: "nope", accent: "red", sparkle: "#FFFFFF" },
			slides: [{ layout: "cover", title: "封面" }],
		});
		expect(bad.ok).toBe(false);
		if (bad.ok) return;
		const paths = bad.issues.map((issue) => issue.path);
		expect(paths).toEqual(expect.arrayContaining(["theme.sparkle", "theme.base", "theme.accent"]));
	});

	it("validates the extended layouts and reports the exact field", () => {
		const statsBad = validatePptDeck({
			title: "T",
			slides: [{ layout: "stats", items: [{ value: "1", label: "a" }] }],
		});
		expect(statsBad.ok).toBe(false);
		if (!statsBad.ok) expect(statsBad.issues[0]).toEqual({ path: "slides[0].items", message: "需要 2 到 4 个指标" });

		const pieBad = validatePptDeck({
			title: "T",
			slides: [
				{
					layout: "chart",
					kind: "pie",
					categories: ["A", "B"],
					series: [
						{ name: "一", values: [1, 2] },
						{ name: "二", values: [3, 4] },
					],
				},
			],
		});
		expect(pieBad.ok).toBe(false);
		if (!pieBad.ok) {
			expect(pieBad.issues.map((issue) => issue.path)).toContain("slides[0].series");
			expect(pieBad.issues.map((issue) => issue.message)).toContain("饼图只支持 1 个数据系列");
		}

		const mismatched = validatePptDeck({
			title: "T",
			slides: [
				{
					layout: "chart",
					kind: "line",
					categories: ["A", "B"],
					series: [{ name: "一", values: [1] }],
				},
			],
		});
		expect(mismatched.ok).toBe(false);
		if (!mismatched.ok) expect(mismatched.issues[0]?.path).toBe("slides[0].series[0].values");
	});

	it("normalizes footer and pageNumbers, and accepts the new layouts end to end", () => {
		const result = validatePptDeck({
			title: "T",
			footer: " 内部资料 ",
			pageNumbers: false,
			slides: [
				{ layout: "cover", eyebrow: "Q4", title: "封面", meta: "2026" },
				{ layout: "section", number: "01", title: "章节" },
				{ layout: "process", steps: [{ title: "甲" }, { title: "乙" }] },
				{ layout: "cards", items: [{ tag: "NEW", title: "一", body: "说明" }, { title: "二" }] },
				{ layout: "split", title: "图文", image: "a.png", bullets: ["要点"] },
				{ layout: "gallery", images: [{ path: "a.png" }, { path: "b.png", caption: "二" }] },
				{ layout: "closing", title: "谢谢", meta: "Vetta" },
			],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.deck.footer).toBe("内部资料");
		expect(result.deck.pageNumbers).toBe(false);
		expect(result.deck.slides[0]).toMatchObject({ eyebrow: "Q4", meta: "2026" });
		expect(result.deck.slides[1]).toMatchObject({ number: "01" });
	});

	it("outline names the payloads of the extended layouts", () => {
		const outline = deckOutline({
			standard: "ppt-deck/v1",
			title: "T",
			slides: [
				{ layout: "stats", title: "数据", items: [{ value: "1", label: "A" }, { value: "2", label: "B" }] },
				{ layout: "process", steps: [{ title: "甲" }, { title: "乙" }] },
				{ layout: "cards", title: "卡", items: [{ title: "一" }, { title: "二" }] },
				{ layout: "chart", title: "图", kind: "bar", categories: ["A", "B"], series: [{ name: "S", values: [1, 2] }] },
				{ layout: "gallery", title: "集", images: [{ path: "a.png" }, { path: "b.png" }] },
			],
		});
		expect(outline).toEqual([
			"1. [stats] 数据 · 2 项",
			"2. [process] 甲 · 2 步",
			"3. [cards] 卡 · 2 卡",
			"4. [chart] 图 · bar · 2 类",
			"5. [gallery] 集 · 2 图",
		]);
	});
});

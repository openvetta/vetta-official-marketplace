import { describe, expect, it } from "vitest";
import type { PptDeck, PptSlide } from "../src/domain/deck";
import { applyPptEdits } from "../src/domain/operations";

const base: PptDeck = {
	standard: "ppt-deck/v1",
	title: "原标题",
	size: "16:9",
	theme: "ember",
	slides: [
		{ layout: "cover", title: "封面" },
		{ layout: "bullets", title: "第二页", bullets: ["甲"] },
		{ layout: "closing", title: "谢谢" },
	],
};

const titlesOf = (deck: PptDeck): (string | undefined)[] =>
	deck.slides.map((slide: PptSlide) => ("title" in slide ? slide.title : slide.layout === "quote" ? slide.quote : undefined));

describe("deck edit operations", () => {
	it("applies the common revise flow without mutating the input", () => {
		const edited = applyPptEdits(base, [
			{ op: "set-title", title: "新标题" },
			{ op: "set-theme", theme: "graphite" },
			{ op: "replace-slide", index: 1, slide: { layout: "bullets", title: "改过的第二页", bullets: ["乙", "丙"] } },
			{ op: "append-slide", slide: { layout: "quote", quote: "结尾一句" } },
			{ op: "set-notes", index: 0, notes: "讲慢一点" },
		]);
		expect(edited.title).toBe("新标题");
		expect(edited.theme).toBe("graphite");
		expect(edited.slides).toHaveLength(4);
		expect(edited.slides[1]).toMatchObject({ title: "改过的第二页", bullets: ["乙", "丙"] });
		expect(edited.slides[0]?.notes).toBe("讲慢一点");
		expect(base.title).toBe("原标题");
		expect(base.slides).toHaveLength(3);
	});

	it("inserts, moves and deletes by zero-based page index", () => {
		const inserted = applyPptEdits(base, [
			{ op: "insert-slide", index: 1, slide: { layout: "section", title: "插入的章节" } },
		]);
		expect(titlesOf(inserted)).toEqual(["封面", "插入的章节", "第二页", "谢谢"]);
		const moved = applyPptEdits(inserted, [{ op: "move-slide", from: 0, to: 3 }]);
		expect(titlesOf(moved)).toEqual(["插入的章节", "第二页", "谢谢", "封面"]);
		const deleted = applyPptEdits(moved, [{ op: "delete-slide", index: 1 }]);
		expect(titlesOf(deleted)).toEqual(["插入的章节", "谢谢", "封面"]);
	});

	it("refuses an out-of-range page and says how many pages exist", () => {
		expect(() => applyPptEdits(base, [{ op: "delete-slide", index: 3 }])).toThrow(
			/operations\[0\] delete-slide：页码 3 超出范围，这份 Deck 共 3 页/,
		);
		expect(() => applyPptEdits(base, [{ op: "insert-slide", index: 4, slide: { layout: "cover", title: "x" } }])).toThrow(
			/插入位置 4 超出范围 0\.\.3/,
		);
	});

	it("refuses to leave a deck with no slides", () => {
		expect(() =>
			applyPptEdits({ ...base, slides: [{ layout: "cover", title: "唯一" }] }, [{ op: "delete-slide", index: 0 }]),
		).toThrow(/至少保留一页/);
	});

	it("switches theme to an override object and changes size", () => {
		const edited = applyPptEdits(base, [
			{ op: "set-theme", theme: { base: "ocean", accent: "#112233" } },
			{ op: "set-size", size: "4:3" },
			{ op: "set-subtitle", subtitle: "副标题" },
		]);
		expect(edited.theme).toEqual({ base: "ocean", accent: "#112233" });
		expect(edited.size).toBe("4:3");
		expect(edited.subtitle).toBe("副标题");
	});

	it("refuses a move to a position outside the deck", () => {
		expect(() => applyPptEdits(base, [{ op: "move-slide", from: 0, to: 9 }])).toThrow(/目标位置 9 超出范围/);
	});
});

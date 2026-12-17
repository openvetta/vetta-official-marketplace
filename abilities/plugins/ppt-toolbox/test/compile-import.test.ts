import { strFromU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { compilePptDeck, type PptEmbeddedImage } from "../src/domain/compile";
import type { PptDeck, PptSlide } from "../src/domain/deck";
import { importPptx } from "../src/domain/import";

function slideXmls(bytes: Uint8Array): string[] {
	const files = unzipSync(bytes);
	return Object.keys(files)
		.map((name) => ({ name, number: Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] ?? NaN) }))
		.filter((entry) => Number.isFinite(entry.number))
		.sort((left, right) => left.number - right.number)
		.map((entry) => strFromU8(files[entry.name]));
}

function slideSize(bytes: Uint8Array): string[] | undefined {
	return /<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(
		strFromU8(unzipSync(bytes)["ppt/presentation.xml"]),
	)?.slice(1);
}

/** 1×1 透明 PNG，够让 pptxgenjs 把图片嵌进包里。 */
const pixel: PptEmbeddedImage = {
	mimeType: "image/png",
	data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
};

const fullDeck: PptDeck = {
	standard: "ppt-deck/v1",
	title: "全版式验收",
	size: "16:9",
	theme: "ocean",
	footer: "Vetta · 2026",
	slides: [
		{ layout: "cover", eyebrow: "Q4", title: "季度复盘", subtitle: "2026 Q4", meta: "产品与增长" },
		{ layout: "section", number: "01", title: "第一部分", subtitle: "数据" },
		{
			layout: "bullets",
			eyebrow: "结论前置",
			title: "三件事",
			bullets: ["发布 0.6", { text: "留存提升", detail: "D30 +4.2pp", level: 1 }],
			notes: "讲慢一点",
		},
		{
			layout: "columns",
			title: "两条路径",
			columns: [
				{ heading: "产品", bullets: ["甲"] },
				{ heading: "增长", bullets: ["乙", "丙"] },
			],
		},
		{ layout: "quote", quote: "先让用户看见结果。", attribution: "内部复盘" },
		{ layout: "table", title: "指标", columns: ["指标", "本季"], rows: [["MAU", "12.4万"]] },
		{ layout: "image", title: "现场", path: "assets/a.png", caption: "产品图", fit: "cover" },
		{
			layout: "stats",
			title: "关键数字",
			items: [
				{ value: "12.4万", label: "MAU", detail: "环比 +8%" },
				{ value: "38%", label: "留存" },
			],
		},
		{
			layout: "process",
			title: "上线流程",
			steps: [{ title: "调研", detail: "访谈" }, { title: "设计" }, { title: "发布" }],
		},
		{
			layout: "cards",
			title: "三条策略",
			items: [
				{ tag: "NEW", title: "第一", body: "说明一" },
				{ title: "第二" },
				{ title: "第三" },
			],
		},
		{
			layout: "split",
			title: "图文并排",
			image: "assets/b.png",
			side: "left",
			bullets: ["要点甲", "要点乙"],
			caption: "图注 B",
		},
		{
			layout: "chart",
			title: "季度销量",
			kind: "bar",
			categories: ["Q1", "Q2", "Q3"],
			series: [{ name: "销量", values: [12, 18, 9] }],
			unit: "万",
			caption: "来源：内部",
		},
		{
			layout: "gallery",
			title: "图集",
			images: [
				{ path: "assets/g1.png", caption: "一" },
				{ path: "assets/g2.png" },
			],
		},
		{ layout: "closing", title: "谢谢", subtitle: "问题与讨论", meta: "Vetta" },
	],
};

const allImages = new Map<string, PptEmbeddedImage>(
	["assets/a.png", "assets/b.png", "assets/g1.png", "assets/g2.png"].map((path) => [path, pixel]),
);

function slideTitles(slides: PptSlide[]): string[] {
	return slides.map((slide) => ("title" in slide ? slide.title ?? "" : ""));
}

describe("Deck → PPTX compiler", () => {
	it("writes one slide, the title metadata and the notes into a real PPTX package", async () => {
		const { bytes, warnings } = await compilePptDeck({
			...fullDeck,
			slides: [{ layout: "cover", title: "季度复盘", subtitle: "2026 Q4", notes: "开场" }],
		});
		expect(warnings).toEqual([]);
		expect(bytes.byteLength).toBeGreaterThan(1000);
		const files = unzipSync(bytes);
		expect(files["ppt/presentation.xml"]).toBeDefined();
		expect(files["docProps/core.xml"]).toBeDefined();
		const xml = strFromU8(files["ppt/slides/slide1.xml"]);
		expect(xml).toContain("季度复盘");
		expect(xml).toContain("2026 Q4");
		expect(Object.keys(files).some((name) => name.startsWith("ppt/notesSlides/"))).toBe(true);
	});

	it("uses 4:3 geometry only when the deck asks for it", async () => {
		const wide = await compilePptDeck({ ...fullDeck, slides: [{ layout: "cover", title: "A" }] });
		const tall = await compilePptDeck({ ...fullDeck, size: "4:3", slides: [{ layout: "cover", title: "A" }] });
		const ratio = (bytes: Uint8Array) => {
			const [cx, cy] = slideSize(bytes) ?? [];
			return Number(cx) / Number(cy);
		};
		expect(ratio(wide.bytes)).toBeCloseTo(16 / 9, 2);
		expect(ratio(tall.bytes)).toBeCloseTo(4 / 3, 4);
		expect(slideSize(tall.bytes)?.[1]).toBe("6858000");
	});

	it("renders every one of the 14 layouts with its content and never drops a slide", async () => {
		const { bytes, warnings } = await compilePptDeck(fullDeck, { images: allImages });
		expect(warnings).toEqual([]);
		const xmls = slideXmls(bytes);
		expect(xmls).toHaveLength(fullDeck.slides.length);
		expect(xmls[0]).toContain("季度复盘");
		expect(xmls[1]).toContain("01");
		expect(xmls[2]).toContain("D30 +4.2pp");
		expect(xmls[3]).toContain("两条路径");
		expect(xmls[4]).toContain("先让用户看见结果");
		expect(xmls[5]).toContain("12.4万");
		expect(xmls[7]).toContain("环比 +8%");
		expect(xmls[8]).toContain("上线流程");
		expect(xmls[9]).toContain("三条策略");
		expect(xmls[10]).toContain("图文并排");
		expect(xmls[12]).toContain("图集");
		expect(xmls[13]).toContain("谢谢");
		// 图片确实嵌进包；图表是独立 part，不在 slide 文本里。
		expect(xmls[6]).toContain("<p:pic>");
		expect(xmls[10]).toContain("<p:pic>");
		expect(xmls[12]).toContain("<p:pic>");
		const files = unzipSync(bytes);
		const chart = Object.keys(files).find((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name));
		expect(chart).toBeDefined();
		expect(strFromU8(files[chart as string])).toContain("销量");
	});

	it("warns by page for missing images in image, split and gallery slides", async () => {
		const { bytes, warnings } = await compilePptDeck(fullDeck);
		expect(warnings).toEqual([
			"第 7 页引用的图片未找到：assets/a.png",
			"第 11 页引用的图片未找到：assets/b.png",
			"第 13 页引用的图片未找到：assets/g1.png",
			"第 13 页引用的图片未找到：assets/g2.png",
		]);
		expect(bytes.byteLength).toBeGreaterThan(1000);
	});

	it("applies a theme override object to the generated colors", async () => {
		const { bytes } = await compilePptDeck({
			...fullDeck,
			theme: { base: "ocean", accent: "#112233" },
			slides: [
				{ layout: "cover", title: "品牌色" },
				{ layout: "section", title: "章节" },
			],
		});
		const xmls = slideXmls(bytes);
		expect(xmls[0]).toContain("112233");
		expect(xmls[1]).toContain("112233");
	});

	it("keeps text readable on the accent fill of a dark theme", async () => {
		const { bytes } = await compilePptDeck({
			...fullDeck,
			theme: "midnight",
			slides: [{ layout: "section", title: "深色章节" }],
		});
		const xml = slideXmls(bytes)[0] ?? "";
		// midnight 的强调色是浅蓝，章节标题必须用深色字，不能继续用白色。
		expect(xml).toContain("111111");
	});
});

describe("PPTX → Deck text-layer import", () => {
	it("round-trips all 14 layouts back through a generated PPTX", async () => {
		const { bytes } = await compilePptDeck(fullDeck, { images: allImages });
		const imported = importPptx(bytes);
		expect(imported.deck.title).toBe("全版式验收");
		expect(imported.deck.size).toBe("16:9");
		expect(imported.deck.footer).toBe("Vetta · 2026");
		expect(imported.deck.slides.map((slide) => slide.layout)).toEqual(fullDeck.slides.map((slide) => slide.layout));
		expect(slideTitles(imported.deck.slides)).toEqual(slideTitles(fullDeck.slides));
		expect(imported.warnings[0]).toContain("文本层");

		expect(imported.deck.slides[2]).toMatchObject({
			layout: "bullets",
			eyebrow: "结论前置",
			bullets: ["发布 0.6", { text: "留存提升", detail: "D30 +4.2pp", level: 1 }],
			notes: "讲慢一点",
		});
		expect(imported.deck.slides[7]).toMatchObject({
			layout: "stats",
			items: [
				{ value: "12.4万", label: "MAU", detail: "环比 +8%" },
				{ value: "38%", label: "留存" },
			],
		});
		expect(imported.deck.slides[8]).toMatchObject({
			layout: "process",
			steps: [{ title: "调研", detail: "访谈" }, { title: "设计" }, { title: "发布" }],
		});
		expect(imported.deck.slides[9]).toMatchObject({
			layout: "cards",
			items: [
				{ tag: "NEW", title: "第一", body: "说明一" },
				{ title: "第二" },
				{ title: "第三" },
			],
		});
		expect(imported.deck.slides[10]).toMatchObject({
			layout: "split",
			side: "left",
			bullets: ["要点甲", "要点乙"],
			caption: "图注 B",
		});
		expect(imported.deck.slides[11]).toMatchObject({
			layout: "chart",
			kind: "bar",
			categories: ["Q1", "Q2", "Q3"],
			series: [{ name: "销量", values: [12, 18, 9] }],
		});
		expect(imported.deck.slides[12]).toMatchObject({ layout: "gallery" });
		const gallery = imported.deck.slides[12];
		expect(gallery?.layout === "gallery" ? gallery.images : []).toHaveLength(2);
		expect(imported.deck.slides[13]).toMatchObject({ layout: "closing", subtitle: "问题与讨论", meta: "Vetta" });
	});

	it("round-trips page-numbers off and footer back to the deck", async () => {
		const { bytes } = await compilePptDeck(
			{ ...fullDeck, footer: "内部资料", pageNumbers: false, slides: [fullDeck.slides[0]!, fullDeck.slides[1]!] },
			{ images: allImages },
		);
		const imported = importPptx(bytes);
		expect(imported.deck.footer).toBe("内部资料");
		expect(imported.deck.pageNumbers).toBe(false);
	});

	it("falls back to text heuristics for a foreign PPTX without ppt-* shape names", () => {
		const shape = (name: string, type: string, text: string) =>
			`<p:sp><p:nvSpPr><p:cNvPr id="1" name="${name}"/>` +
			`<p:cNvSpPr><p:ph type="${type}"/></p:cNvSpPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/>` +
			`<a:ext cx="1" cy="1"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
		const slide = (...shapes: string[]) => `<p:sld><p:cSld><p:spTree>${shapes.join("")}</p:spTree></p:cSld></p:sld>`;
		const bytes = zipSync({
			"ppt/presentation.xml": new TextEncoder().encode(
				'<p:presentation><p:sldSz cx="12192000" cy="6858000"/></p:presentation>',
			),
			"docProps/core.xml": new TextEncoder().encode(
				"<cp:coreProperties><dc:title>外部方案</dc:title></cp:coreProperties>",
			),
			"ppt/slides/slide1.xml": new TextEncoder().encode(slide(shape("Title 1", "ctrTitle", "外部方案"))),
			"ppt/slides/slide2.xml": new TextEncoder().encode(
				slide(shape("Title 2", "title", "现状"), shape("Body 1", "body", "第一点"), shape("Body 2", "body", "第二点")),
			),
		});
		const imported = importPptx(bytes);
		expect(imported.deck.title).toBe("外部方案");
		expect(imported.deck.slides.map((item) => item.layout)).toEqual(["cover", "bullets"]);
		expect(imported.warnings[0]).toContain("文本层");
	});

	it("fails with a readable message for a file that is not a PPTX", () => {
		expect(() => importPptx(new Uint8Array([1, 2, 3, 4]))).toThrow(/无法解压 PPTX/);
	});
});

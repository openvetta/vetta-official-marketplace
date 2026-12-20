/**
 * PPTX → Deck 的「文本层」导入。
 *
 * 两种来源：
 *  - 本工具编译出的 PPTX 用 `ppt-*` 形状名标注结构，按名字可以无损读回统一标准；
 *  - 外部生成的 PPTX 只能按 OOXML 文字、表格、备注做启发式还原，版式、字体、图片、
 *    动画与配色都不会还原，调用方必须把这个事实告诉用户。
 */
import { strFromU8, unzipSync } from "fflate";
import type { PptChartKind, PptChartSeries, PptBullet, PptDeck, PptSlide } from "./deck";
import { PPT_DECK_STANDARD, validatePptDeck } from "./deck";

export interface PptImportResult {
	deck: PptDeck;
	warnings: string[];
}

interface TextShape {
	name: string;
	text: string;
	paragraphs: { text: string; level: 0 | 1 }[];
	x: number;
	y: number;
	placeholder?: string;
}

/** 本工具生成、但图片本体装不进标准时的占位说明。 */
const IMAGE_PLACEHOLDER = "(导入的 PPTX 图片未随文本层还原)";
const X_TOLERANCE = 200_000;

const XML_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

function clip(value: string, max: number): string {
	const trimmed = value.trim();
	return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function decodeXml(value: string): string {
	return value.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (match, entity: string) => {
		if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
		if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
		return XML_ENTITIES[entity] ?? match;
	});
}

function collectTextRuns(xml: string): string {
	const runs: string[] = [];
	// `<a:br/>` 是同一段落内的软换行（要点正文与支持性说明之间），保留成换行符。
	for (const match of xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\s*\/>/g)) {
		runs.push(match[1] === undefined ? "\n" : decodeXml(match[1]));
	}
	return runs.join("");
}

function paragraphsOf(xml: string): { text: string; level: 0 | 1 }[] {
	const paragraphs: { text: string; level: 0 | 1 }[] = [];
	for (const match of xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
		const body = match[1] ?? "";
		const level = Number(/<a:pPr[^>]*\blvl="(\d+)"/.exec(body)?.[1] ?? "0");
		const text = collectTextRuns(body).trim();
		if (text.length > 0) paragraphs.push({ text, level: Math.min(level, 1) as 0 | 1 });
	}
	return paragraphs;
}

function shapesOf(xml: string): TextShape[] {
	const shapes: TextShape[] = [];
	for (const match of xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)) {
		const body = match[1] ?? "";
		const paragraphs = paragraphsOf(body);
		if (paragraphs.length === 0) continue;
		const offset = /<a:off x="(-?\d+)" y="(-?\d+)"/.exec(body);
		const name = /<p:cNvPr[^>]*\bname="([^"]*)"/.exec(body)?.[1] ?? "";
		shapes.push({
			name,
			text: paragraphs.map((paragraph) => paragraph.text).join("\n"),
			paragraphs,
			x: Number(offset?.[1] ?? "0"),
			y: Number(offset?.[2] ?? "0"),
			placeholder: /<p:ph[^>]*\btype="([^"]+)"/.exec(body)?.[1],
		});
	}
	return shapes.sort((left, right) => left.y - right.y || left.x - right.x);
}

function tableOf(xml: string): { columns: string[]; rows: string[][] } | undefined {
	const table = /<a:tbl>([\s\S]*?)<\/a:tbl>/.exec(xml)?.[1];
	if (!table) return undefined;
	const rows: string[][] = [];
	for (const rowMatch of table.matchAll(/<a:tr[^>]*>([\s\S]*?)<\/a:tr>/g)) {
		const cells: string[] = [];
		for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<a:tc[^>]*>([\s\S]*?)<\/a:tc>/g)) {
			cells.push(collectTextRuns(cellMatch[1] ?? "").trim());
		}
		if (cells.length > 0) rows.push(cells);
	}
	if (rows.length < 2) return undefined;
	const [columns, ...body] = rows;
	if (columns.length < 2) return undefined;
	const width = Math.min(columns.length, 8);
	return {
		columns: columns.slice(0, width).map((column) => clip(column, 60)),
		rows: body.slice(0, 12).map((row) =>
			Array.from({ length: width }, (_, index) => clip(row[index] ?? "", 120)),
		),
	};
}

function notesOf(files: Record<string, Uint8Array>, slideNumber: number): string | undefined {
	const raw = files[`ppt/notesSlides/notesSlide${slideNumber}.xml`];
	if (!raw) return undefined;
	const text = paragraphsOf(strFromU8(raw))
		.map((paragraph) => clip(paragraph.text, 2000))
		.filter((line) => !/^\d+$/.test(line))
		.join("\n")
		.trim();
	return text.length > 0 ? text : undefined;
}

function deckTitle(files: Record<string, Uint8Array>): string | undefined {
	const core = files["docProps/core.xml"];
	if (!core) return undefined;
	const title = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(strFromU8(core))?.[1];
	const decoded = title ? clip(decodeXml(title), 160) : "";
	return decoded.length > 0 ? decoded : undefined;
}

function slideSizeEmu(files: Record<string, Uint8Array>): { cx: number; cy: number } {
	const presentation = files["ppt/presentation.xml"];
	if (!presentation) return { cx: 12192000, cy: 6858000 };
	const match = /<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(strFromU8(presentation));
	if (!match) return { cx: 12192000, cy: 6858000 };
	return { cx: Number(match[1]), cy: Number(match[2]) };
}

function sizeOf(files: Record<string, Uint8Array>): "16:9" | "4:3" {
	const { cx, cy } = slideSizeEmu(files);
	const ratio = cx / cy;
	return Math.abs(ratio - 16 / 9) <= Math.abs(ratio - 4 / 3) ? "16:9" : "4:3";
}

function toBullets(paragraphs: { text: string; level: 0 | 1 }[]): PptBullet[] {
	const bullets: PptBullet[] = [];
	for (const paragraph of paragraphs.slice(0, 12)) {
		const [first, ...rest] = paragraph.text.split("\n");
		const text = clip(first ?? "", 200);
		if (text.length === 0) continue;
		const detail = clip(rest.join(" ").trim(), 300);
		if (detail.length === 0) {
			bullets.push(paragraph.level === 0 ? text : { text, level: 1 });
		} else {
			bullets.push({ text, detail, level: paragraph.level });
		}
	}
	return bullets;
}

function pictureCount(xml: string): number {
	return [...xml.matchAll(/<p:pic>/g)].length;
}

/** 页码是渲染时加的装饰，不该在导入结果里变成正文。 */
function isDecorationText(text: string, name = ""): boolean {
	if (name === "ppt-page-number") return true;
	const normalized = text.trim();
	return normalized.length === 0 || /^\d{1,2}\s*\/\s*\d{1,2}$/.test(normalized);
}

function columnGroups(shapes: TextShape[]): TextShape[][] {
	const groups: TextShape[][] = [];
	for (const shape of shapes) {
		const group = groups.find((candidate) => Math.abs(candidate[0].x - shape.x) < X_TOLERANCE);
		if (group) group.push(shape);
		else groups.push([shape]);
	}
	return groups.sort((left, right) => left[0].x - right[0].x);
}

function resolvePart(baseDir: string, target: string): string {
	const normalizedTarget = target.replace(/\\/g, "/");
	const parts = normalizedTarget.startsWith("/") ? [] : baseDir.split("/").filter(Boolean);
	for (const segment of normalizedTarget.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") parts.pop();
		else parts.push(segment);
	}
	return parts.join("/");
}

/** 读取 `ppt/charts/chartN.xml`，把柱状/折线/饼图还原成标准里的 chart 页。 */
function chartOf(
	files: Record<string, Uint8Array>,
	slideXml: string,
	slideNumber: number,
): { kind: PptChartKind; categories: string[]; series: PptChartSeries[] } | undefined {
	const relId = /<c:chart[^>]*\br:id="([^"]+)"/.exec(slideXml)?.[1];
	if (!relId) return undefined;
	const relsRaw = files[`ppt/slides/_rels/slide${slideNumber}.xml.rels`];
	if (!relsRaw) return undefined;
	const relationship = new RegExp(`<Relationship[^>]*\\bId="${relId}"[^>]*>`).exec(strFromU8(relsRaw))?.[0];
	const target = relationship ? /\bTarget="([^"]+)"/.exec(relationship)?.[1] : undefined;
	if (!target) return undefined;
	const part = files[resolvePart("ppt/slides", target)];
	if (!part) return undefined;
	const chartXml = strFromU8(part);
	const kindMatch = /<c:(barChart|lineChart|pieChart)\b/.exec(chartXml);
	if (!kindMatch) return undefined;
	const kind = (kindMatch[1] === "barChart" ? "bar" : kindMatch[1] === "lineChart" ? "line" : "pie") as PptChartKind;

	const pointsOf = (block: string): { index: number; value: string }[] => {
		const points: { index: number; value: string }[] = [];
		for (const match of block.matchAll(/<c:pt[^>]*\bidx="(\d+)"[^>]*>[\s\S]*?<c:v>([\s\S]*?)<\/c:v>[\s\S]*?<\/c:pt>/g)) {
			points.push({ index: Number(match[1]), value: decodeXml(match[2] ?? "") });
		}
		return points.sort((left, right) => left.index - right.index);
	};

	let categories: string[] = [];
	const series: PptChartSeries[] = [];
	for (const match of chartXml.matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)) {
		const block = match[1] ?? "";
		const rawName = /<c:tx>[\s\S]*?<c:v>([\s\S]*?)<\/c:v>/.exec(block)?.[1];
		const name = clip(rawName ? decodeXml(rawName) : `Series ${series.length + 1}`, 30);
		const categoryBlock = /<c:cat>([\s\S]*?)<\/c:cat>/.exec(block)?.[1] ?? "";
		const valueBlock = /<c:val>([\s\S]*?)<\/c:val>/.exec(block)?.[1] ?? "";
		const categoryPoints = pointsOf(categoryBlock).map((point) => clip(point.value, 30));
		const valuePoints = pointsOf(valueBlock).map((point) => {
			const parsed = Number(point.value);
			return Number.isFinite(parsed) ? parsed : 0;
		});
		if (categories.length === 0 && categoryPoints.length > 0) categories = categoryPoints;
		series.push({ name, values: valuePoints.slice(0, 12) });
		if (series.length >= 3) break;
	}
	if (series.length === 0) return undefined;
	categories = categories.slice(0, 12);
	if (categories.length < 2) {
		const width = Math.max(...series.map((item) => item.values.length), 2);
		categories = Array.from({ length: Math.min(width, 12) }, (_, index) => `Item ${index + 1}`);
	}
	const width = categories.length;
	const normalized = series.map((item) => ({
		name: item.name,
		values: Array.from({ length: width }, (_, index) => item.values[index] ?? 0),
	}));
	return { kind, categories, series: normalized };
}

/** 卡片可能是 1 行也可能是 2 行：先按行的 y 归组，再在行内按 x 排序。 */
function orderCards(cards: TextShape[]): TextShape[] {
	const rows: TextShape[][] = [];
	for (const card of [...cards].sort((left, right) => left.y - right.y || left.x - right.x)) {
		const row = rows.find((candidate) => Math.abs(candidate[0]!.y - card.y) < 900_000);
		if (row) row.push(card);
		else rows.push([card]);
	}
	return rows.flatMap((row) => row.sort((left, right) => left.x - right.x));
}

/** 同一列内、纵向最接近的伙伴形状（卡片可能换行，纯按 x 会配错行）。 */
function nearestByPosition(shapes: TextShape[], anchor: TextShape): TextShape | undefined {
	return shapes
		.filter((shape) => Math.abs(shape.x - anchor.x) < X_TOLERANCE)
		.sort((left, right) => Math.abs(left.y - anchor.y) - Math.abs(right.y - anchor.y))[0];
}

function nearestByX(shapes: TextShape[], x: number): TextShape | undefined {
	return shapes
		.slice()
		.sort((left, right) => Math.abs(left.x - x) - Math.abs(right.x - x))
		.find((shape) => Math.abs(shape.x - x) < X_TOLERANCE);
}

/**
 * 本工具编译出的 PPTX 用形状名标注结构；按名字读回比猜坐标可靠得多。
 * `pageNumbers` 能否读回由外层根据整份文件是否出现过页码决定。
 */
function slideFromStandard(
	xml: string,
	shapes: TextShape[],
	index: number,
	total: number,
	files: Record<string, Uint8Array>,
): PptSlide | undefined {
	const notes = notesOf(files, index + 1);
	const named = (name: string): TextShape[] => shapes.filter((shape) => shape.name === name);
	const first = (name: string): TextShape | undefined => named(name)[0];
	const titleShape = first("ppt-title");
	const title = clip(titleShape?.text ?? "", 160);
	const contentTitle = clip(title, 120);
	const eyebrow = clip(first("ppt-eyebrow")?.text ?? "", 48);
	const subtitle = clip(first("ppt-subtitle")?.text ?? "", 200);
	const meta = clip(first("ppt-meta")?.text ?? "", 120);
	const notesPart = notes ? { notes } : {};
	const eyebrowPart = eyebrow ? { eyebrow } : {};
	const halfWidth = slideSizeEmu(files).cx / 2;

	const table = tableOf(xml);
	if (table) {
		return {
			layout: "table",
			...(title ? { title } : {}),
			columns: table.columns,
			rows: table.rows,
			...eyebrowPart,
			...notesPart,
		};
	}

	const chart = chartOf(files, xml, index + 1);
	if (chart) {
		return {
			layout: "chart",
			kind: chart.kind,
			...(title ? { title } : {}),
			categories: chart.categories,
			series: chart.series,
			...eyebrowPart,
			...notesPart,
		};
	}

	const quoteShape = first("ppt-quote");
	if (quoteShape) {
		const attribution = clip(first("ppt-attribution")?.text ?? "", 80);
		return {
			layout: "quote",
			quote: clip(quoteShape.text, 400),
			...(attribution ? { attribution } : {}),
			...notesPart,
		};
	}

	const statValues = named("ppt-stat-value").sort((left, right) => left.x - right.x);
	if (statValues.length > 0) {
		const labels = named("ppt-stat-label");
		const details = named("ppt-stat-detail");
		const items = statValues.map((valueShape) => {
			const label = nearestByX(labels, valueShape.x);
			const detail = nearestByX(details, valueShape.x);
			return {
				value: clip(valueShape.text, 24),
				label: clip(label?.text ?? "", 60),
				...(detail ? { detail: clip(detail.text, 100) } : {}),
			};
		});
		return {
			layout: "stats",
			...(title ? { title } : {}),
			items,
			...eyebrowPart,
			...notesPart,
		};
	}

	const stepTitles = named("ppt-step-title").sort((left, right) => left.x - right.x);
	if (stepTitles.length > 0) {
		const details = named("ppt-step-detail");
		const steps = stepTitles.map((stepShape) => {
			const detail = nearestByX(details, stepShape.x);
			return {
				title: clip(stepShape.text, 60),
				...(detail ? { detail: clip(detail.text, 120) } : {}),
			};
		});
		return {
			layout: "process",
			...(title ? { title } : {}),
			steps,
			...eyebrowPart,
			...notesPart,
		};
	}

	const cardTitles = orderCards(named("ppt-card-title"));
	if (cardTitles.length > 0) {
		const tags = named("ppt-card-tag");
		const bodies = named("ppt-card-body");
		const items = cardTitles.map((cardTitle) => {
			const tag = nearestByPosition(tags, cardTitle);
			const bodyShape = nearestByPosition(bodies, cardTitle);
			return {
				title: clip(cardTitle.text, 60),
				...(tag ? { tag: clip(tag.text, 20) } : {}),
				...(bodyShape ? { body: clip(bodyShape.text, 180) } : {}),
			};
		});
		return {
			layout: "cards",
			...(title ? { title } : {}),
			items,
			...eyebrowPart,
			...notesPart,
		};
	}

	const columnBodies = named("ppt-column-body").sort((left, right) => left.x - right.x);
	if (columnBodies.length >= 2) {
		const columnHeadings = named("ppt-column-heading");
		const columns = columnBodies.slice(0, 3).map((shape) => {
			const heading = nearestByX(columnHeadings, shape.x);
			return {
				...(heading ? { heading: clip(heading.text, 60) } : {}),
				bullets: toBullets(shape.paragraphs),
			};
		});
		return {
			layout: "columns",
			title: contentTitle || `Slide ${index + 1}`,
			columns,
			...eyebrowPart,
			...notesPart,
		};
	}

	const bodyShape = first("ppt-body");
	const placeholderTexts = named("ppt-image-placeholder-text");
	const imageCount = pictureCount(xml) + placeholderTexts.length;
	const caption = clip(first("ppt-caption")?.text ?? "", 200);

	if (bodyShape && imageCount >= 1) {
		const side = bodyShape.x < halfWidth ? "right" : "left";
		return {
			layout: "split",
			title: contentTitle || `Slide ${index + 1}`,
			image: IMAGE_PLACEHOLDER,
			side,
			bullets: toBullets(bodyShape.paragraphs),
			...(caption ? { caption } : {}),
			...eyebrowPart,
			...notesPart,
		};
	}

	if (imageCount >= 2) {
		const captions = named("ppt-caption");
		const images = Array.from({ length: Math.min(imageCount, 3) }, (_, position) => {
			const source = captions[position];
			return {
				path: IMAGE_PLACEHOLDER,
				...(source ? { caption: clip(source.text, 120) } : {}),
			};
		});
		return {
			layout: "gallery",
			...(title ? { title } : {}),
			images,
			...eyebrowPart,
			...notesPart,
		};
	}

	if (imageCount === 1) {
		return {
			layout: "image",
			...(title ? { title } : {}),
			path: IMAGE_PLACEHOLDER,
			...(caption ? { caption } : {}),
			...eyebrowPart,
			...notesPart,
		};
	}

	if (bodyShape) {
		return {
			layout: "bullets",
			title: contentTitle || `Slide ${index + 1}`,
			bullets: toBullets(bodyShape.paragraphs),
			...eyebrowPart,
			...notesPart,
		};
	}

	if (!titleShape) return undefined;
	if (index === 0) {
		return {
			layout: "cover",
			title,
			...(subtitle ? { subtitle } : {}),
			...(meta ? { meta } : {}),
			...eyebrowPart,
			...notesPart,
		};
	}
	if (index === total - 1) {
		return {
			layout: "closing",
			title,
			...(subtitle ? { subtitle } : {}),
			...(meta ? { meta } : {}),
			...notesPart,
		};
	}
	const number = clip(first("ppt-section-number")?.text ?? "", 8);
	return {
		layout: "section",
		title: contentTitle,
		...(number ? { number } : {}),
		...(subtitle ? { subtitle } : {}),
		...notesPart,
	};
}

function slideFromForeign(
	xml: string,
	allShapes: TextShape[],
	index: number,
	total: number,
	files: Record<string, Uint8Array>,
): PptSlide {
	const notes = notesOf(files, index + 1);
	const shapes = allShapes.filter((shape) => !isDecorationText(shape.text, shape.name));
	const table = tableOf(xml);
	const pictures = pictureCount(xml);
	const explicitTitleShape = shapes.find(
		(shape) => shape.placeholder === "ctrTitle" || shape.placeholder === "title",
	);
	const titleShape = explicitTitleShape ?? shapes[0];
	const title = clip(titleShape?.text.split("\n")[0] ?? "", 160);
	const contentTitle = clip(title, 120);
	const subtitleShape = shapes.find((shape) => shape.placeholder === "subTitle");
	const bodyShapes = shapes.filter((shape) => shape !== titleShape && shape !== subtitleShape);
	const groups = columnGroups(bodyShapes);
	const paragraphs = groups.flatMap((group) => group.flatMap((shape) => shape.paragraphs));

	if (table) {
		return {
			layout: "table",
			...(title ? { title } : {}),
			columns: table.columns,
			rows: table.rows,
			...(notes ? { notes } : {}),
		};
	}
	if (pictures > 0 && paragraphs.every((paragraph) => paragraph.text.length <= 40)) {
		return {
			layout: "image",
			...(title ? { title } : {}),
			path: IMAGE_PLACEHOLDER,
			...(notes ? { notes } : {}),
		};
	}
	if (index === 0 && title) {
		return {
			layout: "cover",
			title,
			...(subtitleShape?.text ? { subtitle: clip(subtitleShape.text, 200) } : {}),
			...(notes ? { notes } : {}),
		};
	}
	if (index === total - 1 && title && paragraphs.length <= 1) {
		const subtitle = groups[0]
			?.flatMap((shape) => shape.paragraphs)
			.map((item) => item.text)
			.join(" ");
		return {
			layout: "closing",
			title,
			...(subtitle ? { subtitle: clip(subtitle, 200) } : {}),
			...(notes ? { notes } : {}),
		};
	}
	// 无标题、一个大段文字 + 一行署名：这就是引用页在 OOXML 里的样子。
	if (paragraphs.length >= 1 && paragraphs.length <= 2 && (paragraphs[0]?.text.length ?? 0) >= 40) {
		return {
			layout: "quote",
			quote: clip(paragraphs[0]?.text ?? "", 400),
			...(paragraphs[1] ? { attribution: clip(paragraphs[1].text, 80) } : {}),
			...(notes ? { notes } : {}),
		};
	}
	if (groups.length >= 2) {
		const columns = groups
			.slice(0, 3)
			.map((group) => {
				const items = group.flatMap((shape) => shape.paragraphs);
				const heading = items.length > 1 && (items[0]?.text.length ?? 0) <= 24 ? items[0]?.text : undefined;
				const bullets = heading ? items.slice(1) : items;
				return { ...(heading ? { heading } : {}), bullets: toBullets(bullets) };
			})
			.filter((column) => column.bullets.length > 0);
		if (columns.length >= 2) {
			return {
				layout: "columns",
				title: contentTitle || `Slide ${index + 1}`,
				columns,
				...(notes ? { notes } : {}),
			};
		}
	}
	if (paragraphs.length === 0) {
		return {
			layout: "section",
			title: contentTitle || `Slide ${index + 1}`,
			...(notes ? { notes } : {}),
		};
	}
	return {
		layout: "bullets",
		title: contentTitle || `Slide ${index + 1}`,
		bullets: toBullets(paragraphs),
		...(notes ? { notes } : {}),
	};
}

/** 解析 PPTX 二进制。任何结构问题都以可读错误抛出，不返回半份 Deck。 */
export function importPptx(bytes: Uint8Array): PptImportResult {
	let files: Record<string, Uint8Array>;
	try {
		files = unzipSync(bytes);
	} catch (error) {
		throw new Error(
			`无法解压 PPTX（文件可能损坏或被加密）：${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const slideNames = Object.keys(files)
		.map((name) => ({ name, number: /^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] }))
		.filter((entry) => entry.number !== undefined)
		.sort((left, right) => Number(left.number) - Number(right.number));
	if (slideNames.length === 0) {
		throw new Error("PPTX 中没有找到幻灯片内容（ppt/slides）");
	}
	const warnings: string[] = [
		"这是文本层导入：版式、字体、配色、图片、动画与图表都没有还原。",
	];
	let standardSlideCount = 0;
	let footer: string | undefined;
	let hasPageNumbers = false;
	const slides = slideNames.map((entry, index) => {
		const xml = strFromU8(files[entry.name]);
		const shapes = shapesOf(xml);
		const footerShape = shapes.find((shape) => shape.name === "ppt-footer");
		if (footerShape && !footer) footer = clip(footerShape.text, 80);
		if (shapes.some((shape) => shape.name === "ppt-page-number")) hasPageNumbers = true;
		if (shapes.some((shape) => shape.name.startsWith("ppt-"))) {
			const standard = slideFromStandard(xml, shapes, index, slideNames.length, files);
			if (standard) {
				standardSlideCount += 1;
				return standard;
			}
		}
		return slideFromForeign(xml, shapes, index, slideNames.length, files);
	});
	if (standardSlideCount > 0 && standardSlideCount < slides.length) {
		warnings.push("这份 PPTX 混合了本工具与外部的版式，外部页只做了文本层还原。");
	}
	const firstSlide = slides[0];
	const firstSlideTitle = firstSlide && "title" in firstSlide ? firstSlide.title : undefined;
	const title = deckTitle(files) ?? firstSlideTitle ?? "Imported presentation";
	const validation = validatePptDeck({
		standard: PPT_DECK_STANDARD,
		title,
		size: sizeOf(files),
		...(footer && footer !== title ? { footer } : {}),
		...(standardSlideCount > 0 ? { pageNumbers: hasPageNumbers } : {}),
		slides,
	});
	if (!validation.ok) {
		const detail = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join("；");
		throw new Error(`导入结果无法满足 Deck 标准：${detail}`);
	}
	return { deck: validation.deck, warnings };
}

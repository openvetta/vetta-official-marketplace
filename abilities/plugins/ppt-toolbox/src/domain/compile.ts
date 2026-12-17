/**
 * Deck → PPTX 编译器。
 *
 * 只依赖 pptxgenjs 的公开 API，不读文件系统：图片由调用方先读成 base64 传进来，
 * 生成过程因此可以在测试里完整跑通。所有文本框都带 `objectName`（`ppt-*`），
 * `import.ts` 据此把本工具生成的文件无损读回统一标准。
 */
import pptxgen from "pptxgenjs";
import type { PptBullet, PptDeck, PptSlide } from "./deck";
import { contrastInk, mixHex, resolvePptPalette, type PptPalette } from "./theme";

export interface PptEmbeddedImage {
	/** 纯 base64（不含 data: 前缀）。 */
	data: string;
	mimeType: string;
}

export interface PptCompileOptions {
	/** 以 Deck 里的 `path` 为键。缺图时该页退化为说明页并记一条警告。 */
	images?: ReadonlyMap<string, PptEmbeddedImage>;
}

export interface PptCompileResult {
	bytes: Uint8Array;
	warnings: string[];
}

interface LayoutMetrics {
	width: number;
	height: number;
	/** 左右页边距。 */
	margin: number;
	/** 页脚与页码所在高度。 */
	footerY: number;
}

const LAYOUT_16_9 = { name: "PPT_16X9", width: 13.333, height: 7.5 };
const LAYOUT_4_3 = { name: "PPT_4X3", width: 10, height: 7.5 };
const MARGIN = 0.9;
const HEADER_RULE_Y = 1.66;
const CONTENT_TOP = 1.95;
const CONTENT_BOTTOM = 6.62;
const FOOTER_Y = 6.95;

const FONT_FACES = {
	sans: "Arial",
	serif: "Georgia",
	mono: "Courier New",
} as const;

function rgba(color: string): string {
	return color.replace(/^#/, "").toUpperCase();
}

function bulletLine(bullet: PptBullet): { text: string; detail?: string; level: 0 | 1 } {
	if (typeof bullet === "string") return { text: bullet, level: 0 };
	return { text: bullet.text, ...(bullet.detail ? { detail: bullet.detail } : {}), level: bullet.level ?? 0 };
}

/** 把要点列表转成 pptxgenjs 的多段文本（每个要点一段，detail 作为次级小字）。 */
function bulletRuns(bulletList: readonly PptBullet[], palette: PptPalette): pptxgen.TextProps[] {
	const runs: pptxgen.TextProps[] = [];
	bulletList.forEach((bullet, index) => {
		const line = bulletLine(bullet);
		const isLast = index === bulletList.length - 1;
		runs.push({
			text: line.text,
			options: {
				bullet: true,
				indentLevel: line.level,
				...(line.detail ? {} : { breakLine: !isLast, paraSpaceAfter: 6 }),
			},
		});
		if (line.detail) {
			runs.push({
				text: line.detail,
				options: {
					softBreakBefore: true,
					fontSize: 11,
					color: rgba(palette.muted),
					indentLevel: line.level + 1,
					breakLine: !isLast,
					paraSpaceAfter: 6,
				},
			});
		}
	});
	return runs;
}

function addRule(slide: pptxgen.Slide, palette: PptPalette, x: number, y: number, w: number, height = 0.02): void {
	slide.addShape("rect", {
		objectName: "ppt-rule",
		x,
		y,
		w,
		h: height,
		fill: { color: rgba(palette.hairline) },
		line: { color: rgba(palette.hairline), width: 0 },
	});
}

function addAccentBar(slide: pptxgen.Slide, color: string, x: number, y: number, w: number, h: number, name = "ppt-accent"): void {
	slide.addShape("rect", {
		objectName: name,
		x,
		y,
		w,
		h,
		fill: { color: rgba(color) },
		line: { color: rgba(color), width: 0 },
	});
}

/** 页眉：可选 eyebrow + 标题 + 分隔线。返回正文可用的起始 y。 */
function addHeader(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	header: { eyebrow?: string; title?: string },
): number {
	const contentWidth = metrics.width - metrics.margin * 2;
	let y = 0.52;
	if (header.eyebrow) {
		slide.addText(header.eyebrow, {
			objectName: "ppt-eyebrow",
			x: metrics.margin,
			y,
			w: contentWidth,
			h: 0.3,
			fontFace: FONT_FACES[palette.font],
			fontSize: 11,
			bold: true,
			color: rgba(palette.accent),
			margin: 0,
			valign: "middle",
		});
		y += 0.3;
	}
	if (header.title) {
		slide.addText(header.title, {
			objectName: "ppt-title",
			x: metrics.margin,
			y,
			w: contentWidth,
			h: 0.82,
			fontFace: FONT_FACES[palette.font],
			fontSize: 26,
			bold: true,
			color: rgba(palette.ink),
			margin: 0,
			valign: "middle",
		});
		addRule(slide, palette, metrics.margin, HEADER_RULE_Y, contentWidth);
		return CONTENT_TOP;
	}
	return y + 0.15;
}

function addChrome(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	deck: PptDeck,
	index: number,
	total: number,
	options: { numbered?: boolean; mutedColor?: string } = {},
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const muted = options.mutedColor ?? palette.muted;
	const footer = deck.footer ?? deck.title;
	slide.addText(footer, {
		objectName: "ppt-footer",
		x: metrics.margin,
		y: FOOTER_Y,
		w: contentWidth - 1.2,
		h: 0.28,
		fontFace: FONT_FACES[palette.font],
		fontSize: 8,
		color: rgba(muted),
		margin: 0,
		valign: "middle",
	});
	if (deck.pageNumbers !== false && options.numbered !== false) {
		slide.addText(`${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`, {
			objectName: "ppt-page-number",
			x: metrics.width - metrics.margin - 1.2,
			y: FOOTER_Y,
			w: 1.2,
			h: 0.28,
			fontFace: FONT_FACES[palette.font],
			fontSize: 9,
			color: rgba(muted),
			align: "right",
			margin: 0,
			valign: "middle",
		});
	}
}

function renderCover(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "cover" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	addAccentBar(slide, palette.accent, 0, 0, 0.32, metrics.height, "ppt-cover-bar");
	let y = 1.9;
	if (body.eyebrow) {
		slide.addText(body.eyebrow, {
			objectName: "ppt-eyebrow",
			x: metrics.margin + 0.3,
			y,
			w: contentWidth - 0.3,
			h: 0.4,
			fontFace: FONT_FACES[palette.font],
			fontSize: 13,
			bold: true,
			color: rgba(palette.accent),
			margin: 0,
			valign: "middle",
		});
		y += 0.55;
	}
	slide.addText(body.title, {
		objectName: "ppt-title",
		x: metrics.margin + 0.3,
		y,
		w: contentWidth - 0.3,
		h: 1.9,
		fontFace: FONT_FACES[palette.font],
		fontSize: 40,
		bold: true,
		color: rgba(palette.ink),
		margin: 0,
		valign: "top",
	});
	addAccentBar(slide, palette.accent, metrics.margin + 0.3, y + 2.05, 1.6, 0.06);
	let detailY = y + 2.3;
	if (body.subtitle) {
		slide.addText(body.subtitle, {
			objectName: "ppt-subtitle",
			x: metrics.margin + 0.3,
			y: detailY,
			w: contentWidth - 0.3,
			h: 0.8,
			fontFace: FONT_FACES[palette.font],
			fontSize: 16,
			color: rgba(palette.muted),
			margin: 0,
			valign: "top",
		});
		detailY += 0.85;
	}
	if (body.meta) {
		slide.addText(body.meta, {
			objectName: "ppt-meta",
			x: metrics.margin + 0.3,
			y: detailY,
			w: contentWidth - 0.3,
			h: 0.4,
			fontFace: FONT_FACES[palette.font],
			fontSize: 11,
			color: rgba(palette.muted),
			margin: 0,
			valign: "middle",
		});
	}
}

function renderSection(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "section" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const textColor = contrastInk(palette.accent);
	addAccentBar(slide, palette.accent, 0, 0, metrics.width, metrics.height, "ppt-section-bg");
	let y = 2.35;
	if (body.number) {
		slide.addText(body.number, {
			objectName: "ppt-section-number",
			x: metrics.margin,
			y,
			w: contentWidth,
			h: 0.9,
			fontFace: FONT_FACES[palette.font],
			fontSize: 44,
			bold: true,
			color: textColor,
			margin: 0,
			valign: "middle",
		});
		y += 0.95;
	}
	slide.addText(body.title, {
		objectName: "ppt-title",
		x: metrics.margin,
		y,
		w: contentWidth,
		h: 1.2,
		fontFace: FONT_FACES[palette.font],
		fontSize: 34,
		bold: true,
		color: textColor,
		margin: 0,
		valign: "middle",
	});
	if (body.subtitle) {
		slide.addText(body.subtitle, {
			objectName: "ppt-subtitle",
			x: metrics.margin,
			y: y + 1.25,
			w: contentWidth,
			h: 0.8,
			fontFace: FONT_FACES[palette.font],
			fontSize: 15,
			color: textColor,
			margin: 0,
			valign: "top",
		});
	}
}

function renderBullets(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "bullets" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = addHeader(slide, palette, metrics, body);
	slide.addText(bulletRuns(body.bullets, palette), {
		objectName: "ppt-body",
		x: metrics.margin + 0.15,
		y: Math.max(top, CONTENT_TOP),
		w: contentWidth - 0.3,
		h: CONTENT_BOTTOM - Math.max(top, CONTENT_TOP),
		fontFace: FONT_FACES[palette.font],
		fontSize: 17,
		color: rgba(palette.ink),
		margin: 0,
		valign: "top",
	});
}

function renderColumns(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "columns" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), CONTENT_TOP);
	const gap = 0.4;
	const count = body.columns.length;
	const columnWidth = (contentWidth - gap * (count - 1)) / count;
	const cardHeight = CONTENT_BOTTOM - top;
	body.columns.forEach((column, position) => {
		const x = metrics.margin + position * (columnWidth + gap);
		slide.addShape("rect", {
			objectName: "ppt-column-card",
			x,
			y: top,
			w: columnWidth,
			h: cardHeight,
			fill: { color: rgba(palette.surface) },
			line: { color: rgba(palette.hairline), width: 1 },
		});
		addAccentBar(slide, palette.accent, x, top, columnWidth, 0.05, "ppt-column-rule");
		let textTop = top + 0.25;
		if (column.heading) {
			slide.addText(column.heading, {
				objectName: "ppt-column-heading",
				x: x + 0.2,
				y: textTop,
				w: columnWidth - 0.4,
				h: 0.45,
				fontFace: FONT_FACES[palette.font],
				fontSize: 13,
				bold: true,
				color: rgba(palette.accent),
				margin: 0,
				valign: "middle",
			});
			textTop += 0.5;
		}
		slide.addText(bulletRuns(column.bullets, palette), {
			objectName: "ppt-column-body",
			x: x + 0.2,
			y: textTop,
			w: columnWidth - 0.4,
			h: top + cardHeight - textTop - 0.15,
			fontFace: FONT_FACES[palette.font],
			fontSize: 13,
			color: rgba(palette.ink),
			margin: 0,
			valign: "top",
		});
	});
}

function renderQuote(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "quote" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	addAccentBar(slide, palette.accent, metrics.margin + 0.1, 1.45, 0.08, 4.3, "ppt-quote-bar");
	slide.addText(body.quote, {
		objectName: "ppt-quote",
		x: metrics.margin + 0.5,
		y: 1.5,
		w: contentWidth - 0.7,
		h: 3.5,
		fontFace: FONT_FACES[palette.font],
		fontSize: 24,
		italic: true,
		color: rgba(palette.ink),
		margin: 0,
		valign: "top",
	});
	if (body.attribution) {
		slide.addText(body.attribution, {
			objectName: "ppt-attribution",
			x: metrics.margin + 0.5,
			y: 5.05,
			w: contentWidth - 0.7,
			h: 0.5,
			fontFace: FONT_FACES[palette.font],
			fontSize: 13,
			color: rgba(palette.muted),
			margin: 0,
		});
	}
}

function renderTable(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "table" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = addHeader(slide, palette, metrics, { eyebrow: body.eyebrow, title: body.title });
	const rows = [
		body.columns.map((column) => ({
			text: column,
			options: {
				bold: true,
				color: rgba(palette.ink),
				fill: { color: rgba(palette.accentSoft) },
				fontFace: FONT_FACES[palette.font],
				fontSize: 12,
			},
		})),
		...body.rows.map((row) =>
			row.map((cell) => ({
				text: cell,
				options: {
					color: rgba(palette.ink),
					fontFace: FONT_FACES[palette.font],
					fontSize: 11,
				},
			})),
		),
	];
	const rowHeight = body.rows.length > 7 ? 0.36 : 0.44;
	slide.addTable(rows, {
		objectName: "ppt-table",
		x: metrics.margin,
		y: Math.max(top, CONTENT_TOP),
		w: contentWidth,
		rowH: rowHeight,
		border: { type: "solid", color: rgba(palette.hairline), pt: 1 },
		margin: 0.08,
		valign: "middle",
	});
}

function addImageArea(
	slide: pptxgen.Slide,
	palette: PptPalette,
	area: { x: number; y: number; w: number; h: number },
	path: string,
	image: PptEmbeddedImage | undefined,
	options: { fit?: "cover" | "contain"; objectName?: string } = {},
): void {
	if (image) {
		slide.addImage({
			objectName: options.objectName ?? "ppt-image",
			data: `${image.mimeType};base64,${image.data}`,
			x: area.x,
			y: area.y,
			w: area.w,
			h: area.h,
			sizing: { type: options.fit ?? "contain", w: area.w, h: area.h },
		});
		return;
	}
	slide.addShape("rect", {
		objectName: "ppt-image-placeholder",
		x: area.x,
		y: area.y,
		w: area.w,
		h: area.h,
		fill: { color: rgba(palette.accentSoft) },
		line: { color: rgba(palette.hairline), width: 1 },
	});
	slide.addText(path, {
		objectName: "ppt-image-placeholder-text",
		x: area.x + 0.15,
		y: area.y + area.h / 2 - 0.2,
		w: area.w - 0.3,
		h: 0.4,
		fontFace: FONT_FACES[palette.font],
		fontSize: 10,
		color: rgba(palette.muted),
		align: "center",
		margin: 0,
		valign: "middle",
	});
}

function renderImage(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "image" }>,
	image: PptEmbeddedImage | undefined,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), CONTENT_TOP);
	const captionHeight = body.caption ? 0.4 : 0;
	addImageArea(
		slide,
		palette,
		{ x: metrics.margin, y: top, w: contentWidth, h: CONTENT_BOTTOM - top - captionHeight },
		body.path,
		image,
		{ fit: body.fit },
	);
	if (body.caption) {
		slide.addText(body.caption, {
			objectName: "ppt-caption",
			x: metrics.margin,
			y: CONTENT_BOTTOM - 0.35,
			w: contentWidth,
			h: 0.3,
			fontFace: FONT_FACES[palette.font],
			fontSize: 10,
			color: rgba(palette.muted),
			margin: 0,
		});
	}
}

function renderClosing(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "closing" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	slide.addText(body.title, {
		objectName: "ppt-title",
		x: metrics.margin,
		y: 2.7,
		w: contentWidth,
		h: 1.3,
		fontFace: FONT_FACES[palette.font],
		fontSize: 36,
		bold: true,
		align: "center",
		color: rgba(palette.ink),
		margin: 0,
		valign: "middle",
	});
	addAccentBar(slide, palette.accent, metrics.width / 2 - 0.8, 4.2, 1.6, 0.05, "ppt-closing-rule");
	let y = 4.4;
	if (body.subtitle) {
		slide.addText(body.subtitle, {
			objectName: "ppt-subtitle",
			x: metrics.margin,
			y,
			w: contentWidth,
			h: 0.75,
			fontFace: FONT_FACES[palette.font],
			fontSize: 15,
			align: "center",
			color: rgba(palette.muted),
			margin: 0,
		});
		y += 0.8;
	}
	if (body.meta) {
		slide.addText(body.meta, {
			objectName: "ppt-meta",
			x: metrics.margin,
			y,
			w: contentWidth,
			h: 0.4,
			fontFace: FONT_FACES[palette.font],
			fontSize: 11,
			align: "center",
			color: rgba(palette.muted),
			margin: 0,
		});
	}
}

function renderStats(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "stats" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), 1.95);
	const count = body.items.length;
	const gap = 0.35;
	const cardWidth = (contentWidth - gap * (count - 1)) / count;
	const cardHeight = Math.min(3.4, CONTENT_BOTTOM - top);
	const cardTop = top + Math.max(0, (CONTENT_BOTTOM - top - cardHeight) / 2);
	body.items.forEach((item, position) => {
		const x = metrics.margin + position * (cardWidth + gap);
		slide.addShape("rect", {
			objectName: "ppt-stat-card",
			x,
			y: cardTop,
			w: cardWidth,
			h: cardHeight,
			fill: { color: rgba(palette.surface) },
			line: { color: rgba(palette.hairline), width: 1 },
		});
		addAccentBar(slide, palette.accent, x, cardTop, cardWidth, 0.07, "ppt-stat-rule");
		slide.addText(item.value, {
			objectName: "ppt-stat-value",
			x: x + 0.22,
			y: cardTop + 0.3,
			w: cardWidth - 0.44,
			h: 0.95,
			fontFace: FONT_FACES[palette.font],
			fontSize: count > 3 ? 28 : 34,
			bold: true,
			color: rgba(palette.accent),
			margin: 0,
			valign: "middle",
		});
		slide.addText(item.label, {
			objectName: "ppt-stat-label",
			x: x + 0.22,
			y: cardTop + 1.3,
			w: cardWidth - 0.44,
			h: 0.45,
			fontFace: FONT_FACES[palette.font],
			fontSize: 13,
			bold: true,
			color: rgba(palette.ink),
			margin: 0,
			valign: "middle",
		});
		if (item.detail) {
			slide.addText(item.detail, {
				objectName: "ppt-stat-detail",
				x: x + 0.22,
				y: cardTop + 1.8,
				w: cardWidth - 0.44,
				h: cardHeight - 1.95,
				fontFace: FONT_FACES[palette.font],
				fontSize: 11,
				color: rgba(palette.muted),
				margin: 0,
				valign: "top",
			});
		}
	});
}

function renderProcess(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "process" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), 1.95);
	const count = body.steps.length;
	const columnWidth = contentWidth / count;
	const circleSize = 0.62;
	const circleY = top + 0.55;
	// 连接线画在圆圈背后：从首个圆心到末个圆心，高度取圆圈中线。
	slide.addShape("rect", {
		objectName: "ppt-process-track",
		x: metrics.margin + columnWidth / 2,
		y: circleY + circleSize / 2 - 0.015,
		w: contentWidth - columnWidth,
		h: 0.03,
		fill: { color: rgba(palette.hairline) },
		line: { color: rgba(palette.hairline), width: 0 },
	});
	body.steps.forEach((step, position) => {
		const centerX = metrics.margin + columnWidth * position + columnWidth / 2;
		slide.addShape("ellipse", {
			objectName: "ppt-step-circle",
			x: centerX - circleSize / 2,
			y: circleY,
			w: circleSize,
			h: circleSize,
			fill: { color: rgba(palette.accent) },
			line: { color: rgba(palette.accent), width: 0 },
		});
		slide.addText(String(position + 1), {
			objectName: "ppt-step-number",
			x: centerX - circleSize / 2,
			y: circleY,
			w: circleSize,
			h: circleSize,
			fontFace: FONT_FACES[palette.font],
			fontSize: 16,
			bold: true,
			align: "center",
			color: contrastInk(palette.accent),
			margin: 0,
			valign: "middle",
		});
		slide.addText(step.title, {
			objectName: "ppt-step-title",
			x: centerX - columnWidth / 2 + 0.1,
			y: circleY + circleSize + 0.25,
			w: columnWidth - 0.2,
			h: 0.5,
			fontFace: FONT_FACES[palette.font],
			fontSize: 14,
			bold: true,
			align: "center",
			color: rgba(palette.ink),
			margin: 0,
			valign: "top",
		});
		if (step.detail) {
			slide.addText(step.detail, {
				objectName: "ppt-step-detail",
				x: centerX - columnWidth / 2 + 0.1,
				y: circleY + circleSize + 0.8,
				w: columnWidth - 0.2,
				h: 1.6,
				fontFace: FONT_FACES[palette.font],
				fontSize: 11,
				align: "center",
				color: rgba(palette.muted),
				margin: 0,
				valign: "top",
			});
		}
	});
}

function renderCards(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "cards" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), 1.95);
	const count = body.items.length;
	const columns = count === 4 && metrics.width < 12 ? 2 : count;
	const rows = Math.ceil(count / columns);
	const gap = 0.3;
	const cardWidth = (contentWidth - gap * (columns - 1)) / columns;
	const cardHeight = Math.min(3.6, (CONTENT_BOTTOM - top - gap * (rows - 1)) / rows);
	body.items.forEach((item, position) => {
		const column = position % columns;
		const row = Math.floor(position / columns);
		const x = metrics.margin + column * (cardWidth + gap);
		const y = top + row * (cardHeight + gap);
		slide.addShape("rect", {
			objectName: "ppt-card",
			x,
			y,
			w: cardWidth,
			h: cardHeight,
			fill: { color: rgba(palette.surface) },
			line: { color: rgba(palette.hairline), width: 1 },
		});
		addAccentBar(slide, palette.accent, x, y, 0.06, cardHeight, "ppt-card-rule");
		let textTop = y + 0.22;
		if (item.tag) {
			slide.addText(item.tag, {
				objectName: "ppt-card-tag",
				x: x + 0.24,
				y: textTop,
				w: cardWidth - 0.44,
				h: 0.28,
				fontFace: FONT_FACES[palette.font],
				fontSize: 9,
				bold: true,
				color: rgba(palette.accent),
				margin: 0,
				valign: "middle",
			});
			textTop += 0.3;
		}
		slide.addText(item.title, {
			objectName: "ppt-card-title",
			x: x + 0.24,
			y: textTop,
			w: cardWidth - 0.44,
			h: 0.5,
			fontFace: FONT_FACES[palette.font],
			fontSize: 14,
			bold: true,
			color: rgba(palette.ink),
			margin: 0,
			valign: "top",
		});
		textTop += 0.55;
		if (item.body) {
			slide.addText(item.body, {
				objectName: "ppt-card-body",
				x: x + 0.24,
				y: textTop,
				w: cardWidth - 0.44,
				h: y + cardHeight - textTop - 0.15,
				fontFace: FONT_FACES[palette.font],
				fontSize: 11,
				color: rgba(palette.muted),
				margin: 0,
				valign: "top",
			});
		}
	});
}

function renderSplit(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "split" }>,
	image: PptEmbeddedImage | undefined,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), CONTENT_TOP);
	const gap = 0.45;
	const columnWidth = (contentWidth - gap) / 2;
	const imageOnLeft = body.side === "left";
	const imageX = imageOnLeft ? metrics.margin : metrics.margin + columnWidth + gap;
	const textX = imageOnLeft ? metrics.margin + columnWidth + gap : metrics.margin;
	const captionHeight = body.caption ? 0.4 : 0;
	const areaHeight = CONTENT_BOTTOM - top;
	addImageArea(
		slide,
		palette,
		{ x: imageX, y: top, w: columnWidth, h: areaHeight - captionHeight },
		body.image,
		image,
		{ fit: "cover" },
	);
	if (body.caption) {
		slide.addText(body.caption, {
			objectName: "ppt-caption",
			x: imageX,
			y: CONTENT_BOTTOM - 0.32,
			w: columnWidth,
			h: 0.3,
			fontFace: FONT_FACES[palette.font],
			fontSize: 10,
			color: rgba(palette.muted),
			margin: 0,
		});
	}
	slide.addText(bulletRuns(body.bullets, palette), {
		objectName: "ppt-body",
		x: textX,
		y: top,
		w: columnWidth,
		h: areaHeight,
		fontFace: FONT_FACES[palette.font],
		fontSize: 15,
		color: rgba(palette.ink),
		margin: 0,
		valign: "middle",
	});
}

function seriesColors(palette: PptPalette, count: number): string[] {
	const colors = [
		rgba(palette.accent),
		rgba(mixHex(palette.accent, palette.ink, 0.35)),
		rgba(mixHex(palette.accent, palette.background, 0.4)),
	];
	return Array.from({ length: count }, (_, index) => colors[index % colors.length] as string);
}

function renderChart(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "chart" }>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), CONTENT_TOP);
	const noteHeight = body.caption || body.unit ? 0.35 : 0;
	const data = body.series.map((series) => ({
		name: series.name,
		labels: body.categories,
		values: series.values,
	}));
	slide.addChart(body.kind === "pie" ? "pie" : body.kind === "line" ? "line" : "bar", data, {
		objectName: "ppt-chart",
		x: metrics.margin,
		y: top,
		w: contentWidth,
		h: CONTENT_BOTTOM - top - noteHeight,
		chartColors: seriesColors(palette, body.series.length),
		showLegend: body.kind === "pie" || body.series.length > 1,
		legendPos: "b",
		legendColor: rgba(palette.muted),
		catAxisLabelColor: rgba(palette.muted),
		valAxisLabelColor: rgba(palette.muted),
		valGridLine: { color: rgba(palette.hairline), size: 1 },
		dataLabelColor: rgba(palette.ink),
		showValue: body.kind === "pie",
	});
	const note = [body.caption, body.unit].filter(Boolean).join(" · ");
	if (note) {
		slide.addText(note, {
			objectName: "ppt-caption",
			x: metrics.margin,
			y: CONTENT_BOTTOM - 0.32,
			w: contentWidth,
			h: 0.3,
			fontFace: FONT_FACES[palette.font],
			fontSize: 10,
			color: rgba(palette.muted),
			margin: 0,
		});
	}
}

function renderGallery(
	slide: pptxgen.Slide,
	palette: PptPalette,
	metrics: LayoutMetrics,
	body: Extract<PptSlide, { layout: "gallery" }>,
	images: ReadonlyMap<string, PptEmbeddedImage>,
): void {
	const contentWidth = metrics.width - metrics.margin * 2;
	const top = Math.max(addHeader(slide, palette, metrics, body), CONTENT_TOP);
	const count = body.images.length;
	const gap = 0.28;
	const cellWidth = (contentWidth - gap * (count - 1)) / count;
	const captionHeight = body.images.some((image) => image.caption) ? 0.45 : 0;
	body.images.forEach((item, position) => {
		const x = metrics.margin + position * (cellWidth + gap);
		addImageArea(
			slide,
			palette,
			{ x, y: top, w: cellWidth, h: CONTENT_BOTTOM - top - captionHeight },
			item.path,
			images.get(item.path),
			{ fit: "cover" },
		);
		if (item.caption) {
			slide.addText(item.caption, {
				objectName: "ppt-caption",
				x,
				y: CONTENT_BOTTOM - 0.36,
				w: cellWidth,
				h: 0.32,
				fontFace: FONT_FACES[palette.font],
				fontSize: 10,
				color: rgba(palette.muted),
				margin: 0,
			});
		}
	});
}

export async function compilePptDeck(deck: PptDeck, options: PptCompileOptions = {}): Promise<PptCompileResult> {
	const palette = resolvePptPalette(deck.theme);
	const pptx = new pptxgen();
	const layout = deck.size === "4:3" ? LAYOUT_4_3 : LAYOUT_16_9;
	pptx.defineLayout(layout);
	pptx.layout = layout.name;
	pptx.author = "Vetta";
	pptx.company = "Vetta";
	pptx.title = deck.title;
	pptx.subject = deck.subtitle ?? deck.title;
	const metrics: LayoutMetrics = {
		width: layout.width,
		height: layout.height,
		margin: MARGIN,
		footerY: FOOTER_Y,
	};

	const warnings: string[] = [];
	const images = options.images ?? new Map<string, PptEmbeddedImage>();
	const total = deck.slides.length;
	deck.slides.forEach((body, index) => {
		const slide = pptx.addSlide();
		slide.background = { color: rgba(palette.background) };
		let needsImage: string | undefined;
		let image: PptEmbeddedImage | undefined;
		if (body.layout === "image") needsImage = body.path;
		else if (body.layout === "split") needsImage = body.image;
		else if (body.layout === "gallery") {
			for (const item of body.images) {
				if (!images.has(item.path)) warnings.push(`第 ${index + 1} 页引用的图片未找到：${item.path}`);
			}
		}
		if (needsImage !== undefined) {
			image = images.get(needsImage);
			if (!image) warnings.push(`第 ${index + 1} 页引用的图片未找到：${needsImage}`);
		}

		switch (body.layout) {
			case "cover":
				renderCover(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total, { numbered: false });
				break;
			case "section":
				renderSection(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total, {
					mutedColor: contrastInk(palette.accent),
				});
				break;
			case "bullets":
				renderBullets(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "columns":
				renderColumns(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "quote":
				renderQuote(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "table":
				renderTable(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "image":
				renderImage(slide, palette, metrics, body, image);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "closing":
				renderClosing(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "stats":
				renderStats(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "process":
				renderProcess(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "cards":
				renderCards(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "split":
				renderSplit(slide, palette, metrics, body, image);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "chart":
				renderChart(slide, palette, metrics, body);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
			case "gallery":
				renderGallery(slide, palette, metrics, body, images);
				addChrome(slide, palette, metrics, deck, index, total);
				break;
		}
		if (body.notes) slide.addNotes(body.notes);
	});

	const output = await pptx.write({ outputType: "uint8array", compression: true });
	if (!(output instanceof Uint8Array)) {
		throw new Error("PPTX 写入结果不是二进制数据");
	}
	return { bytes: output, warnings };
}

/**
 * PPT 工具箱的统一标准：一份 Deck 描述就是演示文稿的唯一事实源。
 *
 * 生成、编辑、预览都只认这个结构；`.pptx` 是它的编译产物，`<name>.deck.json`
 * 是它的落盘形式。校验刻意写成纯函数，宿主、工具和视图共用同一套判据。
 */

import {
	normalizeHex,
	PPT_PALETTES,
	pptThemeNames,
	type PptThemeSpec,
} from "./theme";

export type { PptThemeSpec } from "./theme";

export const PPT_DECK_STANDARD = "ppt-deck/v1";
export const MAX_SLIDES = 80;

export type PptDeckSize = "16:9" | "4:3";

export type PptBullet =
	| string
	| {
			text: string;
			/** 支持性说明，渲染成次级小字。 */
			detail?: string;
			/** 0 = 一级要点，1 = 二级要点。 */
			level?: 0 | 1;
	  };

export interface PptColumn {
	heading?: string;
	bullets: PptBullet[];
}

export interface PptStatItem {
	value: string;
	label: string;
	detail?: string;
}

export interface PptProcessStep {
	title: string;
	detail?: string;
}

export interface PptCardItem {
	title: string;
	body?: string;
	tag?: string;
}

export interface PptChartSeries {
	name: string;
	values: number[];
}

export type PptChartKind = "bar" | "line" | "pie";

export interface PptGalleryImage {
	path: string;
	caption?: string;
}

interface PptSlideBase {
	notes?: string;
}

export type PptSlide =
	| (PptSlideBase & { layout: "cover"; eyebrow?: string; title: string; subtitle?: string; meta?: string })
	| (PptSlideBase & { layout: "section"; number?: string; title: string; subtitle?: string })
	| (PptSlideBase & { layout: "bullets"; eyebrow?: string; title: string; bullets: PptBullet[] })
	| (PptSlideBase & { layout: "columns"; eyebrow?: string; title: string; columns: PptColumn[] })
	| (PptSlideBase & { layout: "quote"; quote: string; attribution?: string })
	| (PptSlideBase & { layout: "table"; eyebrow?: string; title?: string; columns: string[]; rows: string[][] })
	| (PptSlideBase & {
			layout: "image";
			eyebrow?: string;
			title?: string;
			path: string;
			caption?: string;
			fit?: "cover" | "contain";
	  })
	| (PptSlideBase & { layout: "closing"; title: string; subtitle?: string; meta?: string })
	| (PptSlideBase & { layout: "stats"; eyebrow?: string; title?: string; items: PptStatItem[] })
	| (PptSlideBase & { layout: "process"; eyebrow?: string; title?: string; steps: PptProcessStep[] })
	| (PptSlideBase & { layout: "cards"; eyebrow?: string; title?: string; items: PptCardItem[] })
	| (PptSlideBase & {
			layout: "split";
			eyebrow?: string;
			title: string;
			image: string;
			side?: "left" | "right";
			bullets: PptBullet[];
			caption?: string;
	  })
	| (PptSlideBase & {
			layout: "chart";
			eyebrow?: string;
			title?: string;
			kind: PptChartKind;
			categories: string[];
			series: PptChartSeries[];
			unit?: string;
			caption?: string;
	  })
	| (PptSlideBase & { layout: "gallery"; eyebrow?: string; title?: string; images: PptGalleryImage[] });

export interface PptDeck {
	standard?: typeof PPT_DECK_STANDARD;
	title: string;
	subtitle?: string;
	size?: PptDeckSize;
	/** 预置配色名（ember / graphite / ocean / forest / plum / sand / midnight），或在该主题上覆写颜色的对象。 */
	theme?: PptThemeSpec;
	/** 每页页脚左侧的小字，缺省用 Deck 标题。 */
	footer?: string;
	/** 是否显示页码，缺省 true。 */
	pageNumbers?: boolean;
	slides: PptSlide[];
}

export interface PptDeckIssue {
	/** 定位到具体字段，例如 slides[2].bullets[0].text。 */
	path: string;
	message: string;
}

export type PptDeckValidation =
	| { ok: true; deck: PptDeck }
	| { ok: false; issues: PptDeckIssue[] };

export const SLIDE_LAYOUTS = [
	"cover",
	"section",
	"bullets",
	"columns",
	"quote",
	"table",
	"image",
	"closing",
	"stats",
	"process",
	"cards",
	"split",
	"chart",
	"gallery",
] as const;

export const CHART_KINDS: readonly PptChartKind[] = ["bar", "line", "pie"];

const MAX_ISSUES = 30;
const THEME_KEYS = new Set([
	"base",
	"background",
	"surface",
	"ink",
	"muted",
	"accent",
	"accentSoft",
	"hairline",
	"font",
]);
const THEME_COLOR_KEYS = [
	"background",
	"surface",
	"ink",
	"muted",
	"accent",
	"accentSoft",
	"hairline",
] as const;

class IssueCollector {
	private readonly issues: PptDeckIssue[] = [];

	add(path: string, message: string): void {
		if (this.issues.length < MAX_ISSUES) this.issues.push({ path, message });
	}

	result(): PptDeckIssue[] {
		return this.issues;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 去空白并收敛长度；`null` 表示字段缺省。 */
function text(
	value: unknown,
	path: string,
	issues: IssueCollector,
	options: { required?: boolean; max: number },
): string | undefined {
	if (value === undefined || value === null) {
		if (options.required) issues.add(path, "必填字段缺失");
		return undefined;
	}
	if (typeof value !== "string") {
		issues.add(path, "必须是字符串");
		return undefined;
	}
	const normalized = value.replace(/\r\n/g, "\n").trim();
	if (normalized.length === 0) {
		if (options.required) issues.add(path, "不能为空");
		return undefined;
	}
	if (normalized.length > options.max) {
		issues.add(path, `长度 ${normalized.length} 超过上限 ${options.max}`);
	}
	return normalized;
}

function requireString(value: unknown, path: string, issues: IssueCollector, max: number): string | undefined {
	return text(value, path, issues, { required: true, max });
}

function optionalString(value: unknown, path: string, issues: IssueCollector, max: number): string | undefined {
	return text(value, path, issues, { required: false, max });
}

/** 内容页共用的可选字段：页眉引导语与备注。 */
function slideBase(
	value: Record<string, unknown>,
	path: string,
	issues: IssueCollector,
): { eyebrow?: string; notes?: string } {
	const eyebrow = optionalString(value.eyebrow, `${path}.eyebrow`, issues, 48);
	const notes = optionalString(value.notes, `${path}.notes`, issues, 2000);
	return { ...(eyebrow ? { eyebrow } : {}), ...(notes ? { notes } : {}) };
}

function bullet(value: unknown, path: string, issues: IssueCollector): PptBullet | undefined {
	if (typeof value === "string") {
		return requireString(value, path, issues, 200);
	}
	if (!isRecord(value)) {
		issues.add(path, "要点必须是字符串或 { text, detail?, level? } 对象");
		return undefined;
	}
	const main = requireString(value.text, `${path}.text`, issues, 200);
	if (!main) return undefined;
	const detail = optionalString(value.detail, `${path}.detail`, issues, 300);
	let level: 0 | 1 = 0;
	if (value.level !== undefined) {
		if (value.level === 0 || value.level === 1) level = value.level;
		else issues.add(`${path}.level`, "层级只能是 0 或 1");
	}
	return detail ? { text: main, detail, level } : { text: main, level };
}

function bullets(value: unknown, path: string, issues: IssueCollector, min: number, max: number): PptBullet[] {
	if (!Array.isArray(value)) {
		issues.add(path, "必须是数组");
		return [];
	}
	if (value.length < min) issues.add(path, `至少 ${min} 条`);
	if (value.length > max) issues.add(path, `最多 ${max} 条`);
	const result: PptBullet[] = [];
	for (let index = 0; index < Math.min(value.length, max); index += 1) {
		const parsed = bullet(value[index], `${path}[${index}]`, issues);
		if (parsed !== undefined) result.push(parsed);
	}
	return result;
}

function theme(value: unknown, path: string, issues: IssueCollector): PptThemeSpec | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value === "string") {
		const name = value.trim();
		if (!PPT_PALETTES[name]) {
			issues.add(path, `未知配色 ${name}；可用：${pptThemeNames().join(" / ")}`);
			return undefined;
		}
		return name;
	}
	if (!isRecord(value)) {
		issues.add(path, "theme 必须是配色名或覆写对象");
		return undefined;
	}
	const result: Record<string, string> = {};
	for (const key of Object.keys(value)) {
		if (!THEME_KEYS.has(key)) {
			issues.add(`${path}.${key}`, `未知主题字段 ${key}；可用：${[...THEME_KEYS].join(" / ")}`);
		}
	}
	if (value.base !== undefined) {
		if (typeof value.base !== "string" || !PPT_PALETTES[value.base]) {
			issues.add(`${path}.base`, `未知基础配色；可用：${pptThemeNames().join(" / ")}`);
		} else {
			result.base = value.base;
		}
	}
	for (const key of THEME_COLOR_KEYS) {
		const raw = value[key];
		if (raw === undefined) continue;
		if (typeof raw !== "string") {
			issues.add(`${path}.${key}`, "颜色必须是 6 位十六进制，如 #0F6E8C");
			continue;
		}
		const hex = normalizeHex(raw);
		if (!hex) issues.add(`${path}.${key}`, "颜色必须是 6 位十六进制，如 #0F6E8C");
		else result[key] = hex;
	}
	if (value.font !== undefined) {
		if (value.font === "sans" || value.font === "serif" || value.font === "mono") result.font = value.font;
		else issues.add(`${path}.font`, "font 只能是 sans / serif / mono");
	}
	if (Object.keys(result).length === 0) {
		issues.add(path, "主题对象至少需要 base 或一个颜色字段");
		return undefined;
	}
	return result as PptThemeSpec;
}

function slide(value: unknown, path: string, issues: IssueCollector): PptSlide | undefined {
	if (!isRecord(value)) {
		issues.add(path, "幻灯片必须是对象");
		return undefined;
	}
	const layout = value.layout;
	if (typeof layout !== "string" || !SLIDE_LAYOUTS.includes(layout as never)) {
		issues.add(`${path}.layout`, `layout 必须是 ${SLIDE_LAYOUTS.join(" / ")}`);
		return undefined;
	}

	switch (layout) {
		case "cover":
		case "closing": {
			const title = requireString(value.title, `${path}.title`, issues, 160);
			if (!title) return undefined;
			const subtitle = optionalString(value.subtitle, `${path}.subtitle`, issues, 200);
			const meta = optionalString(value.meta, `${path}.meta`, issues, 120);
			const eyebrow = layout === "cover" ? optionalString(value.eyebrow, `${path}.eyebrow`, issues, 48) : undefined;
			const notes = optionalString(value.notes, `${path}.notes`, issues, 2000);
			return {
				layout,
				title,
				...(eyebrow ? { eyebrow } : {}),
				...(subtitle ? { subtitle } : {}),
				...(meta ? { meta } : {}),
				...(notes ? { notes } : {}),
			};
		}
		case "section": {
			const title = requireString(value.title, `${path}.title`, issues, 120);
			if (!title) return undefined;
			const number = optionalString(value.number, `${path}.number`, issues, 8);
			const subtitle = optionalString(value.subtitle, `${path}.subtitle`, issues, 200);
			const notes = optionalString(value.notes, `${path}.notes`, issues, 2000);
			return {
				layout,
				title,
				...(number ? { number } : {}),
				...(subtitle ? { subtitle } : {}),
				...(notes ? { notes } : {}),
			};
		}
		case "bullets": {
			const title = requireString(value.title, `${path}.title`, issues, 120);
			if (!title) return undefined;
			const items = bullets(value.bullets, `${path}.bullets`, issues, 1, 12);
			if (items.length === 0) return undefined;
			return { layout, title, bullets: items, ...slideBase(value, path, issues) };
		}
		case "columns": {
			const title = requireString(value.title, `${path}.title`, issues, 120);
			if (!title) return undefined;
			if (!Array.isArray(value.columns)) {
				issues.add(`${path}.columns`, "必须是数组");
				return undefined;
			}
			if (value.columns.length < 2 || value.columns.length > 3) {
				issues.add(`${path}.columns`, "需要 2 到 3 栏");
			}
			const columns: PptColumn[] = [];
			for (let index = 0; index < Math.min(value.columns.length, 3); index += 1) {
				const columnPath = `${path}.columns[${index}]`;
				const raw = value.columns[index];
				if (!isRecord(raw)) {
					issues.add(columnPath, "每一栏必须是对象");
					continue;
				}
				const heading = optionalString(raw.heading, `${columnPath}.heading`, issues, 60);
				const columnBullets = bullets(raw.bullets, `${columnPath}.bullets`, issues, 1, 8);
				if (columnBullets.length === 0) continue;
				columns.push({ ...(heading ? { heading } : {}), bullets: columnBullets });
			}
			if (columns.length < 2) return undefined;
			return { layout, title, columns, ...slideBase(value, path, issues) };
		}
		case "quote": {
			const quote = requireString(value.quote, `${path}.quote`, issues, 400);
			if (!quote) return undefined;
			const attribution = optionalString(value.attribution, `${path}.attribution`, issues, 80);
			const notes = optionalString(value.notes, `${path}.notes`, issues, 2000);
			return {
				layout,
				quote,
				...(attribution ? { attribution } : {}),
				...(notes ? { notes } : {}),
			};
		}
		case "table": {
			if (!Array.isArray(value.columns) || value.columns.length < 2 || value.columns.length > 8) {
				issues.add(`${path}.columns`, "表头需要 2 到 8 列");
				return undefined;
			}
			const columns: string[] = [];
			for (let index = 0; index < value.columns.length; index += 1) {
				const cell = requireString(value.columns[index], `${path}.columns[${index}]`, issues, 60);
				if (!cell) return undefined;
				columns.push(cell);
			}
			if (!Array.isArray(value.rows) || value.rows.length === 0) {
				issues.add(`${path}.rows`, "至少需要一行数据");
				return undefined;
			}
			if (value.rows.length > 12) issues.add(`${path}.rows`, "最多 12 行数据");
			const rows: string[][] = [];
			for (let rowIndex = 0; rowIndex < Math.min(value.rows.length, 12); rowIndex += 1) {
				const rawRow = value.rows[rowIndex];
				const rowPath = `${path}.rows[${rowIndex}]`;
				if (!Array.isArray(rawRow)) {
					issues.add(rowPath, "每一行必须是数组");
					continue;
				}
				if (rawRow.length !== columns.length) {
					issues.add(rowPath, `列数 ${rawRow.length} 与表头 ${columns.length} 不一致`);
					continue;
				}
				const row: string[] = [];
				for (let cellIndex = 0; cellIndex < rawRow.length; cellIndex += 1) {
					row.push(optionalString(rawRow[cellIndex], `${rowPath}[${cellIndex}]`, issues, 120) ?? "");
				}
				rows.push(row);
			}
			if (rows.length === 0) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			return {
				layout,
				...(title ? { title } : {}),
				columns,
				rows,
				...slideBase(value, path, issues),
			};
		}
		case "image": {
			const imagePath = requireString(value.path, `${path}.path`, issues, 512);
			if (!imagePath) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			const caption = optionalString(value.caption, `${path}.caption`, issues, 200);
			let fit: "cover" | "contain" | undefined;
			if (value.fit !== undefined) {
				if (value.fit === "cover" || value.fit === "contain") fit = value.fit;
				else issues.add(`${path}.fit`, "fit 只能是 cover 或 contain");
			}
			return {
				layout,
				...(title ? { title } : {}),
				path: imagePath,
				...(caption ? { caption } : {}),
				...(fit ? { fit } : {}),
				...slideBase(value, path, issues),
			};
		}
		case "stats": {
			if (!Array.isArray(value.items) || value.items.length < 2 || value.items.length > 4) {
				issues.add(`${path}.items`, "需要 2 到 4 个指标");
				return undefined;
			}
			const items: PptStatItem[] = [];
			for (let index = 0; index < value.items.length; index += 1) {
				const itemPath = `${path}.items[${index}]`;
				const raw = value.items[index];
				if (!isRecord(raw)) {
					issues.add(itemPath, "每个指标必须是对象");
					continue;
				}
				const statValue = requireString(raw.value, `${itemPath}.value`, issues, 24);
				const label = requireString(raw.label, `${itemPath}.label`, issues, 60);
				if (!statValue || !label) continue;
				const detail = optionalString(raw.detail, `${itemPath}.detail`, issues, 100);
				items.push({ value: statValue, label, ...(detail ? { detail } : {}) });
			}
			if (items.length < 2) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			return { layout, ...(title ? { title } : {}), items, ...slideBase(value, path, issues) };
		}
		case "process": {
			if (!Array.isArray(value.steps) || value.steps.length < 2 || value.steps.length > 5) {
				issues.add(`${path}.steps`, "需要 2 到 5 个步骤");
				return undefined;
			}
			const steps: PptProcessStep[] = [];
			for (let index = 0; index < value.steps.length; index += 1) {
				const stepPath = `${path}.steps[${index}]`;
				const raw = value.steps[index];
				if (!isRecord(raw)) {
					issues.add(stepPath, "每个步骤必须是对象");
					continue;
				}
				const stepTitle = requireString(raw.title, `${stepPath}.title`, issues, 60);
				if (!stepTitle) continue;
				const detail = optionalString(raw.detail, `${stepPath}.detail`, issues, 120);
				steps.push({ title: stepTitle, ...(detail ? { detail } : {}) });
			}
			if (steps.length < 2) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			return { layout, ...(title ? { title } : {}), steps, ...slideBase(value, path, issues) };
		}
		case "cards": {
			if (!Array.isArray(value.items) || value.items.length < 2 || value.items.length > 4) {
				issues.add(`${path}.items`, "需要 2 到 4 张卡片");
				return undefined;
			}
			const items: PptCardItem[] = [];
			for (let index = 0; index < value.items.length; index += 1) {
				const itemPath = `${path}.items[${index}]`;
				const raw = value.items[index];
				if (!isRecord(raw)) {
					issues.add(itemPath, "每张卡片必须是对象");
					continue;
				}
				const cardTitle = requireString(raw.title, `${itemPath}.title`, issues, 60);
				if (!cardTitle) continue;
				const body = optionalString(raw.body, `${itemPath}.body`, issues, 180);
				const tag = optionalString(raw.tag, `${itemPath}.tag`, issues, 20);
				items.push({ title: cardTitle, ...(body ? { body } : {}), ...(tag ? { tag } : {}) });
			}
			if (items.length < 2) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			return { layout, ...(title ? { title } : {}), items, ...slideBase(value, path, issues) };
		}
		case "split": {
			const title = requireString(value.title, `${path}.title`, issues, 120);
			if (!title) return undefined;
			const image = requireString(value.image, `${path}.image`, issues, 512);
			if (!image) return undefined;
			const items = bullets(value.bullets, `${path}.bullets`, issues, 1, 8);
			if (items.length === 0) return undefined;
			let side: "left" | "right" | undefined;
			if (value.side !== undefined) {
				if (value.side === "left" || value.side === "right") side = value.side;
				else issues.add(`${path}.side`, "side 只能是 left 或 right");
			}
			const caption = optionalString(value.caption, `${path}.caption`, issues, 120);
			return {
				layout,
				title,
				image,
				...(side ? { side } : {}),
				bullets: items,
				...(caption ? { caption } : {}),
				...slideBase(value, path, issues),
			};
		}
		case "chart": {
			let kind: PptChartKind | undefined;
			if (value.kind === "bar" || value.kind === "line" || value.kind === "pie") kind = value.kind;
			else issues.add(`${path}.kind`, "kind 只能是 bar / line / pie");
			if (!Array.isArray(value.categories) || value.categories.length < 2 || value.categories.length > 12) {
				issues.add(`${path}.categories`, "需要 2 到 12 个分类");
				return undefined;
			}
			const categories: string[] = [];
			for (let index = 0; index < value.categories.length; index += 1) {
				const category = requireString(value.categories[index], `${path}.categories[${index}]`, issues, 30);
				if (!category) return undefined;
				categories.push(category);
			}
			if (!Array.isArray(value.series) || value.series.length < 1 || value.series.length > 3) {
				issues.add(`${path}.series`, "需要 1 到 3 个数据系列");
				return undefined;
			}
			if (kind === "pie" && value.series.length > 1) {
				issues.add(`${path}.series`, "饼图只支持 1 个数据系列");
			}
			const series: PptChartSeries[] = [];
			for (let index = 0; index < value.series.length; index += 1) {
				const seriesPath = `${path}.series[${index}]`;
				const raw = value.series[index];
				if (!isRecord(raw)) {
					issues.add(seriesPath, "每个系列必须是对象");
					continue;
				}
				const name = requireString(raw.name, `${seriesPath}.name`, issues, 30);
				if (!name) continue;
				if (!Array.isArray(raw.values) || raw.values.length !== categories.length) {
					issues.add(`${seriesPath}.values`, `需要 ${categories.length} 个数值，与 categories 一一对应`);
					continue;
				}
				const values: number[] = [];
				let valid = true;
				for (let valueIndex = 0; valueIndex < raw.values.length; valueIndex += 1) {
					const rawValue = raw.values[valueIndex];
					if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
						issues.add(`${seriesPath}.values[${valueIndex}]`, "必须是有限数值");
						valid = false;
						continue;
					}
					if (kind === "pie" && rawValue < 0) {
						issues.add(`${seriesPath}.values[${valueIndex}]`, "饼图的数值不能为负");
						valid = false;
					}
					values.push(rawValue);
				}
				if (valid) series.push({ name, values });
			}
			if (series.length === 0 || !kind) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			const unit = optionalString(value.unit, `${path}.unit`, issues, 16);
			const caption = optionalString(value.caption, `${path}.caption`, issues, 120);
			return {
				layout,
				kind,
				...(title ? { title } : {}),
				categories,
				series,
				...(unit ? { unit } : {}),
				...(caption ? { caption } : {}),
				...slideBase(value, path, issues),
			};
		}
		case "gallery": {
			if (!Array.isArray(value.images) || value.images.length < 2 || value.images.length > 3) {
				issues.add(`${path}.images`, "需要 2 到 3 张图片");
				return undefined;
			}
			const images: PptGalleryImage[] = [];
			for (let index = 0; index < value.images.length; index += 1) {
				const imagePath = `${path}.images[${index}]`;
				const raw = value.images[index];
				if (!isRecord(raw)) {
					issues.add(imagePath, "每张图片必须是对象");
					continue;
				}
				const imagePathValue = requireString(raw.path, `${imagePath}.path`, issues, 512);
				if (!imagePathValue) continue;
				const caption = optionalString(raw.caption, `${imagePath}.caption`, issues, 120);
				images.push({ path: imagePathValue, ...(caption ? { caption } : {}) });
			}
			if (images.length < 2) return undefined;
			const title = optionalString(value.title, `${path}.title`, issues, 120);
			return { layout, ...(title ? { title } : {}), images, ...slideBase(value, path, issues) };
		}
	}
}

/** 校验并归一化传入的 Deck；所有问题一次返回，便于模型一次改对。 */
export function validatePptDeck(input: unknown): PptDeckValidation {
	const issues = new IssueCollector();
	if (!isRecord(input)) {
		return { ok: false, issues: [{ path: "", message: "Deck 必须是一个对象" }] };
	}
	const title = requireString(input.title, "title", issues, 160);
	const subtitle = optionalString(input.subtitle, "subtitle", issues, 200);
	const footer = optionalString(input.footer, "footer", issues, 80);
	let size: PptDeckSize | undefined;
	if (input.size !== undefined) {
		if (input.size === "16:9" || input.size === "4:3") size = input.size;
		else issues.add("size", "只支持 16:9 或 4:3");
	}
	const resolvedTheme = theme(input.theme, "theme", issues);
	if (input.pageNumbers !== undefined && typeof input.pageNumbers !== "boolean") {
		issues.add("pageNumbers", "必须是布尔值");
	}
	if (input.standard !== undefined && input.standard !== PPT_DECK_STANDARD) {
		issues.add("standard", `只支持 ${PPT_DECK_STANDARD}`);
	}
	if (!Array.isArray(input.slides) || input.slides.length === 0) {
		issues.add("slides", "至少需要一页幻灯片");
		return { ok: false, issues: issues.result() };
	}
	if (input.slides.length > MAX_SLIDES) {
		issues.add("slides", `最多 ${MAX_SLIDES} 页`);
	}
	const slides: PptSlide[] = [];
	for (let index = 0; index < Math.min(input.slides.length, MAX_SLIDES); index += 1) {
		const parsed = slide(input.slides[index], `slides[${index}]`, issues);
		if (parsed) slides.push(parsed);
	}
	if (slides.length !== Math.min(input.slides.length, MAX_SLIDES)) {
		issues.add("slides", "存在无法识别的幻灯片，已列出具体字段");
	}
	if (!title || slides.length === 0 || issues.result().length > 0) {
		return { ok: false, issues: issues.result() };
	}
	return {
		ok: true,
		deck: {
			standard: PPT_DECK_STANDARD,
			title,
			...(subtitle ? { subtitle } : {}),
			size: size ?? "16:9",
			...(resolvedTheme !== undefined ? { theme: resolvedTheme } : {}),
			...(footer ? { footer } : {}),
			...(input.pageNumbers === false ? { pageNumbers: false } : {}),
			slides,
		},
	};
}

/** 一眼能看懂的一份大纲，给模型和列表页共用。 */
export function deckOutline(deck: PptDeck): string[] {
	return deck.slides.map((slide, index) => {
		const prefix = `${index + 1}.`;
		switch (slide.layout) {
			case "table":
				return `${prefix} [table] ${slide.title ?? slide.columns.join(" / ")} · ${slide.rows.length} 行`;
			case "image":
				return `${prefix} [image] ${slide.title ?? slide.path}`;
			case "quote":
				return `${prefix} [quote] ${slide.quote.slice(0, 48)}`;
			case "columns":
				return `${prefix} [columns] ${slide.title} · ${slide.columns.length} 栏`;
			case "bullets":
				return `${prefix} [bullets] ${slide.title} · ${slide.bullets.length} 条`;
			case "stats":
				return `${prefix} [stats] ${slide.title ?? slide.items.map((item) => item.label).join(" / ")} · ${slide.items.length} 项`;
			case "process":
				return `${prefix} [process] ${slide.title ?? slide.steps[0]?.title} · ${slide.steps.length} 步`;
			case "cards":
				return `${prefix} [cards] ${slide.title ?? slide.items[0]?.title} · ${slide.items.length} 卡`;
			case "split":
				return `${prefix} [split] ${slide.title} · ${slide.bullets.length} 条`;
			case "chart":
				return `${prefix} [chart] ${slide.title ?? slide.series[0]?.name} · ${slide.kind} · ${slide.categories.length} 类`;
			case "gallery":
				return `${prefix} [gallery] ${slide.title ?? slide.images[0]?.path} · ${slide.images.length} 图`;
			default:
				return `${prefix} [${slide.layout}] ${slide.title}`;
		}
	});
}

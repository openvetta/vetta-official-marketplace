/**
 * 配色系统。
 *
 * 名称是稳定合同（Deck 里写 `theme: "ocean"`），色值只影响渲染。
 * 除内置主题外，Deck 可以用对象形式在某个主题上覆写少数颜色：
 * `{ "base": "ocean", "accent": "#0F6E8C" }`，用于贴合品牌色。
 */

export interface PptPalette {
	/** 页面底色。 */
	background: string;
	/** 卡片、表头等浮起面。 */
	surface: string;
	/** 主文字色。 */
	ink: string;
	/** 次级文字色。 */
	muted: string;
	/** 强调色：标题条、数字、表头。 */
	accent: string;
	/** 强调色的浅色底。 */
	accentSoft: string;
	/** 分隔线。 */
	hairline: string;
	/** 正文字体族。 */
	font: "sans" | "serif" | "mono";
}

/** Deck 中可写的主题：内置名，或在内置主题上覆写颜色。 */
export type PptThemeSpec =
	| string
	| {
			base?: string;
			background?: string;
			surface?: string;
			ink?: string;
			muted?: string;
			accent?: string;
			accentSoft?: string;
			hairline?: string;
			font?: "sans" | "serif" | "mono";
	  };

export const PPT_PALETTES: Readonly<Record<string, PptPalette>> = Object.freeze({
	ember: {
		background: "FFF9F4",
		surface: "FFFFFF",
		ink: "2A1215",
		muted: "8A6A62",
		accent: "D22645",
		accentSoft: "FDE4E9",
		hairline: "EBD8D2",
		font: "sans",
	},
	graphite: {
		background: "F5F5F4",
		surface: "FFFFFF",
		ink: "1C1C1E",
		muted: "6E6E73",
		accent: "3B4A5A",
		accentSoft: "E5E9ED",
		hairline: "DCDCDC",
		font: "sans",
	},
	ocean: {
		background: "F2F7FA",
		surface: "FFFFFF",
		ink: "102A3A",
		muted: "5A7285",
		accent: "0F6E8C",
		accentSoft: "DBEDF3",
		hairline: "CFDFE7",
		font: "sans",
	},
	forest: {
		background: "F4F7F2",
		surface: "FFFFFF",
		ink: "1F2A1C",
		muted: "5F6E58",
		accent: "2F6B3C",
		accentSoft: "DFEBDD",
		hairline: "D3DECC",
		font: "serif",
	},
	plum: {
		background: "F8F4F7",
		surface: "FFFFFF",
		ink: "2C1B2A",
		muted: "7A6272",
		accent: "6D2E57",
		accentSoft: "F0DCE8",
		hairline: "E3D2DC",
		font: "serif",
	},
	sand: {
		background: "FBF7EE",
		surface: "FFFFFF",
		ink: "33291A",
		muted: "82715A",
		accent: "9A6B2F",
		accentSoft: "F3E4C9",
		hairline: "E6D8BE",
		font: "serif",
	},
	midnight: {
		background: "0F172A",
		surface: "1E293B",
		ink: "F8FAFC",
		muted: "94A3B8",
		accent: "38BDF8",
		accentSoft: "17324D",
		hairline: "334155",
		font: "sans",
	},
});

export const DEFAULT_PPT_THEME = "ember";

export function pptThemeNames(): string[] {
	return Object.keys(PPT_PALETTES);
}

const HEX_PATTERN = /^#?([0-9a-fA-F]{6})$/;

/** 去掉 `#` 并转大写；不是 6 位十六进制时返回 undefined。 */
export function normalizeHex(value: string): string | undefined {
	const match = HEX_PATTERN.exec(value.trim());
	return match ? (match[1] as string).toUpperCase() : undefined;
}

function toRgb(hex: string): [number, number, number] {
	const normalized = normalizeHex(hex) ?? "000000";
	return [
		Number.parseInt(normalized.slice(0, 2), 16),
		Number.parseInt(normalized.slice(2, 4), 16),
		Number.parseInt(normalized.slice(4, 6), 16),
	];
}

function toHex(rgb: readonly number[]): string {
	return rgb
		.map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0"))
		.join("")
		.toUpperCase();
}

/** 线性混合：`weight` 是 `second` 的占比（0..1）。 */
export function mixHex(first: string, second: string, weight: number): string {
	const a = toRgb(first);
	const b = toRgb(second);
	const t = Math.max(0, Math.min(1, weight));
	return toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

export function hexLuminance(hex: string): number {
	const [r, g, b] = toRgb(hex).map((channel) => {
		const value = channel / 255;
		return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 给定底色上可读的文字色（纯黑或纯白）。
 * 阈值取黑白两种文字与底色对比度相等的亮度点（≈0.179），而不是凭感觉的 0.45：
 * #38BDF8 这类明亮强调色在 0.45 下会拿到白字，实际几乎看不清。
 */
export function contrastInk(background: string): string {
	return hexLuminance(background) > 0.179 ? "111111" : "FFFFFF";
}

function isThemeObject(theme: PptThemeSpec | undefined): theme is Exclude<PptThemeSpec, string> {
	return typeof theme === "object" && theme !== null;
}

/** 把内置名或覆写对象解析成完整配色。未知主题回退到缺省主题。 */
export function resolvePptPalette(theme: PptThemeSpec | undefined): PptPalette {
	if (!isThemeObject(theme)) {
		return PPT_PALETTES[theme ?? DEFAULT_PPT_THEME] ?? PPT_PALETTES[DEFAULT_PPT_THEME]!;
	}
	const base = PPT_PALETTES[theme.base ?? DEFAULT_PPT_THEME] ?? PPT_PALETTES[DEFAULT_PPT_THEME]!;
	const palette: PptPalette = { ...base };
	const overridden = (value: string | undefined): string | undefined => {
		if (value === undefined) return undefined;
		const hex = normalizeHex(value);
		return hex ?? undefined;
	};
	const background = overridden(theme.background);
	const surface = overridden(theme.surface);
	const ink = overridden(theme.ink);
	const muted = overridden(theme.muted);
	const accent = overridden(theme.accent);
	const accentSoft = overridden(theme.accentSoft);
	const hairline = overridden(theme.hairline);
	if (background) palette.background = background;
	if (surface) palette.surface = surface;
	if (ink) palette.ink = ink;
	if (theme.font) palette.font = theme.font;

	// 只给主色时，其余层次色从主色与底色推导，避免出现「改了强调色、浅色底还是旧主题」。
	if (muted) palette.muted = muted;
	else if (ink) palette.muted = mixHex(ink, palette.background, 0.42);
	if (accent) palette.accent = accent;
	if (accentSoft) palette.accentSoft = accentSoft;
	else if (accent) palette.accentSoft = mixHex(accent, palette.background, 0.86);
	if (hairline) palette.hairline = hairline;
	else if (background || ink) palette.hairline = mixHex(palette.ink, palette.background, 0.9);
	return palette;
}

/** 主题的显示标签，供预览与工具结果使用。 */
export function describePptTheme(theme: PptThemeSpec | undefined): string {
	if (theme === undefined) return DEFAULT_PPT_THEME;
	if (typeof theme === "string") return theme;
	return theme.base ? `custom (${theme.base})` : "custom";
}

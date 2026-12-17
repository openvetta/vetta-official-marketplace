import { describe, expect, it } from "vitest";
import {
	contrastInk,
	describePptTheme,
	mixHex,
	normalizeHex,
	PPT_PALETTES,
	pptThemeNames,
	resolvePptPalette,
} from "../src/domain/theme";

describe("ppt palette", () => {
	it("ships the documented built-in themes including the dark one", () => {
		expect(pptThemeNames()).toEqual(["ember", "graphite", "ocean", "forest", "plum", "sand", "midnight"]);
	});

	it("resolves a built-in name and falls back to ember for anything unknown", () => {
		expect(resolvePptPalette("ocean")).toBe(PPT_PALETTES.ocean);
		expect(resolvePptPalette(undefined)).toBe(PPT_PALETTES.ember);
		expect(resolvePptPalette("hotdog")).toBe(PPT_PALETTES.ember);
	});

	it("derives dependent colors when a theme override only sets the accent", () => {
		const palette = resolvePptPalette({ base: "ember", accent: "#112233" });
		expect(palette.accent).toBe("112233");
		expect(palette.background).toBe(PPT_PALETTES.ember?.background);
		// 浅色底应由新的强调色与底色推导，而不是继续沿用 ember 的粉色。
		expect(palette.accentSoft).toBe(mixHex("112233", palette.background, 0.86));
		expect(palette.accentSoft).not.toBe(PPT_PALETTES.ember?.accentSoft);
	});

	it("keeps explicit overrides and derives ink/hairline from them", () => {
		const palette = resolvePptPalette({
			base: "graphite",
			background: "#F0F0F0",
			ink: "#101010",
			muted: "#404040",
			hairline: "#CCCCCC",
			font: "mono",
		});
		expect(palette).toMatchObject({
			background: "F0F0F0",
			ink: "101010",
			muted: "404040",
			hairline: "CCCCCC",
			font: "mono",
		});
	});

	it("normalizes hex and mixes linearly", () => {
		expect(normalizeHex("#0f6e8c")).toBe("0F6E8C");
		expect(normalizeHex("0F6E8C")).toBe("0F6E8C");
		expect(normalizeHex("#FFF")).toBeUndefined();
		expect(mixHex("000000", "FFFFFF", 0.5)).toBe("808080");
		expect(mixHex("000000", "FFFFFF", 2)).toBe("FFFFFF");
	});

	it("picks whichever of black or white text is readable on the given background", () => {
		expect(contrastInk("FFFFFF")).toBe("111111");
		expect(contrastInk("D22645")).toBe("FFFFFF");
		// 明亮强调色上不能用白字。
		expect(contrastInk("38BDF8")).toBe("111111");
	});

	it("describes string and object themes for display", () => {
		expect(describePptTheme(undefined)).toBe("ember");
		expect(describePptTheme("ocean")).toBe("ocean");
		expect(describePptTheme({ base: "ocean", accent: "#112233" })).toBe("custom (ocean)");
		expect(describePptTheme({ accent: "#112233" })).toBe("custom");
	});
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readJson<T = Record<string, unknown>>(relativePath: string): T {
	return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8")) as T;
}

function collectPlaceholders(value: unknown, keys = new Set<string>()): Set<string> {
	if (typeof value === "string") {
		for (const match of value.matchAll(/^%([^%]+)%$/g)) keys.add(match[1] as string);
	} else if (Array.isArray(value)) {
		for (const item of value) collectPlaceholders(item, keys);
	} else if (value && typeof value === "object") {
		for (const item of Object.values(value)) collectPlaceholders(item, keys);
	}
	return keys;
}

describe("插件清单与 Skill 展示", () => {
	const manifest = readJson<{
		id: string;
		version: string;
		agent: {
			skillPaths: string[];
			skillPresentation: {
				defaultVisibility: string;
				skills: Record<string, { defaultVisibility: string; displayName: string; displayDescription?: string }>;
			};
		};
	}>("../plugin.json");
	const en = readJson<Record<string, string>>("../locales/en.json");
	const zh = readJson<Record<string, string>>("../locales/zh.json");

	it("公开 ppt-authoring Skill，避免它被插件默认的 hidden 策略隐藏", () => {
		expect(manifest.agent.skillPaths).toContain("agent/skills");
		const presentation = manifest.agent.skillPresentation;
		expect(presentation.defaultVisibility).toBe("hidden");
		expect(presentation.skills["ppt-authoring"]).toMatchObject({
			defaultVisibility: "visible",
			displayName: "%skill.name%",
			displayDescription: "%skill.description%",
		});
	});

	it("Skill 展示名与插件中文/英文名均按用户要求统一", () => {
		expect(en["plugin.name"]).toBe("PPT Toolkit");
		expect(en["skill.name"]).toBe("PPT Toolkit");
		expect(zh["plugin.name"]).toBe("PPT工具箱");
		expect(zh["skill.name"]).toBe("PPT工具箱");
		for (const catalog of [en, zh]) {
			for (const value of Object.values(catalog)) {
				expect(value).not.toContain("PPT Toolbox");
				expect(value).not.toContain("PPT 工具箱");
			}
		}
	});

	it("清单里引用的每个 %key% 都有英文与中文译文，SKILL.md 身份一致", () => {
		const placeholders = collectPlaceholders(manifest);
		expect(placeholders.size).toBeGreaterThan(0);
		for (const key of placeholders) {
			expect(en[key], `en missing ${key}`).toBeTruthy();
			expect(zh[key], `zh missing ${key}`).toBeTruthy();
		}
		const skill = readFileSync(resolve(process.cwd(), "agent/skills/ppt-authoring/SKILL.md"), "utf8");
		expect(skill).toMatch(/^---\nname: ppt-authoring\n/);
		expect(skill).toContain("PPT Toolkit");
		expect(skill).not.toContain("PPT Toolbox");
	});

	it("plugin、ability、package 与市场条目的版本保持一致", () => {
		const pkg = readJson<{ version: string }>("../package.json");
		const ability = readJson<{ version: string }>("../ability.json");
		expect(manifest.version).toBe(pkg.version);
		expect(ability.version).toBe(pkg.version);
		const catalog = readJson<{ abilities: Array<{ slug: string; name: string; version: string }> }>(
			"../../../../.vetta/marketplace.source.json",
		);
		const entry = catalog.abilities.find((item) => item.slug === "ppt-toolbox");
		expect(entry).toMatchObject({ name: "PPT Toolkit", version: pkg.version });
	});
});

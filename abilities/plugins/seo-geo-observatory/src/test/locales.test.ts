import { describe, expect, it } from "vitest";
import { resolveCatalogKey, resolvePluginText, type PluginLocales } from "@vetta-org/plugin-sdk";
import enRaw from "../../locales/en.json";
import zhRaw from "../../locales/zh.json";
import manifest from "../../plugin.json";

describe("Plugin i18n catalogs", () => {
  it("uses flat string maps in locales/en.json and locales/zh.json with matching keys", () => {
    const en = enRaw as Record<string, unknown>;
    const zh = zhRaw as Record<string, unknown>;

    for (const [locale, catalog] of [
      ["en", en],
      ["zh", zh],
    ] as const) {
      for (const [k, v] of Object.entries(catalog)) {
        expect(typeof v, `${locale}.${k} must be a flat string`).toBe("string");
      }
    }

    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());

    const locales: PluginLocales = {
      en: en as Record<string, string>,
      zh: zh as Record<string, string>,
    };

    expect(resolvePluginText(String(manifest.name), locales, "zh", "en")).toBe("SEO 与 GEO 观测台");
    expect(resolvePluginText(String(manifest.name), locales, "en", "en")).toBe("SEO & GEO Observatory");
    expect(resolveCatalogKey("nav.label", locales, "zh", "en")).toBe("SEO 与 GEO");
    expect(resolveCatalogKey("tabs.overview", locales, "zh", "en")).toBe("总览");
    expect(resolveCatalogKey("abilityDetail.summary", locales, "zh", "en", { brands: 2, sites: 5 })).toBe(
      "已跟踪 2 个品牌 · 5 个站点",
    );
  });
});

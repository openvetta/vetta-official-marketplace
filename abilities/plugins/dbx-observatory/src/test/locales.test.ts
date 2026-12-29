import { describe, expect, it } from "vitest";
import {
  ALERT_RULES,
  CAPABILITY_LIMITATION_CODES,
  METRIC_KEYS,
  type ObservatoryErrorCode,
} from "../../service/src/contract";
import en from "../../locales/en.json";
import zh from "../../locales/zh.json";

const ERROR_CODES: ObservatoryErrorCode[] = [
  "dbx_mcp_missing",
  "dbx_mcp_failed",
  "connection_denied",
  "connection_failed",
  "query_failed",
  "unsupported_engine",
  "invalid_request",
  "unauthorized",
  "not_implemented",
  "not_found",
  "unknown",
];

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{(\w+)\}\}/gu)].map((match) => match[1]).sort();
}

describe("dbx-observatory locales", () => {
  it("keeps the same non-empty keys in English and Chinese", () => {
    const enMap = en as Record<string, string>;
    const zhMap = zh as Record<string, string>;
    const enKeys = Object.keys(enMap).sort();
    const zhKeys = Object.keys(zhMap).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const key of enKeys) {
      expect(enMap[key]?.trim().length, `en ${key}`).toBeGreaterThan(0);
      expect(zhMap[key]?.trim().length, `zh ${key}`).toBeGreaterThan(0);
      expect(placeholders(zhMap[key] ?? ""), `placeholders ${key}`).toEqual(
        placeholders(enMap[key] ?? ""),
      );
    }
  });

  it("covers every metric, alert rule, limitation code and failure code", () => {
    const enMap = en as Record<string, string>;
    const zhMap = zh as Record<string, string>;
    const required: string[] = [];
    for (const metric of METRIC_KEYS) required.push(`metric.${metric}`);
    for (const rule of ALERT_RULES) {
      required.push(`alert.rule.${rule}.title`, `alert.rule.${rule}.detail`);
    }
    for (const code of CAPABILITY_LIMITATION_CODES) {
      required.push(`limitation.${code}.title`, `limitation.${code}.impact`, `limitation.${code}.advice`);
    }
    for (const code of ERROR_CODES) required.push(`failure.${code}`);
    for (const key of required) {
      expect(enMap[key], `en ${key}`).toBeTruthy();
      expect(zhMap[key], `zh ${key}`).toBeTruthy();
    }
  });
});

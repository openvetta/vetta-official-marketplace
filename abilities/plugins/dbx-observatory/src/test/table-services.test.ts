import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import zh from "../../locales/zh.json";
import { assessSql, highlightSql } from "../domain/sql-text";
import { columnKind, isMeasure } from "../features/query-result/services/cell-values";
import { chartPoints, suggestChart } from "../features/query-result/services/chart-data";
import { exportRows } from "../features/query-result/services/export-rows";
import { previewResult } from "../tools/result-preview";

describe("assessSql", () => {
  it.each([
    "INSERT INTO t VALUES ('drop table x; delete from y')",
    "UPDATE t SET a = 'it''s' WHERE id = 1",
    "BEGIN; DELETE FROM t WHERE id IN (SELECT id FROM u); COMMIT;",
    "-- drop table t\nUPDATE t SET a = 1 WHERE id = 1",
  ])("lets an ordinary write through: %s", (sql) => expect(assessSql(sql)).toEqual([]));

  it.each([
    ["drop table t", "drop"],
    ["INSERT INTO t VALUES (1); TRUNCATE t", "truncate"],
    ["DELETE FROM t", "no_where"],
    ["DELETE FROM t USING (SELECT id FROM u WHERE id = 1) x", "no_where"],
    ["UPDATE t SET a = 1 -- WHERE id = 1", "no_where"],
    ["GRANT ALL ON t TO bob", "privileges"],
    ["WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x", "other"],
    ["DO $$ BEGIN DROP TABLE t; END $$", "other"],
    ["db.users.deleteMany({})", "other"],
    // Each of these hides a risk under one engine's quoting or comment rules only.
    ["UPDATE t SET a = 1 # WHERE id = 1", "no_where"],
    ["INSERT INTO t VALUES ('\\'); DROP TABLE t; -- ')", "drop"],
    ["INSERT INTO t VALUES (1--1); DROP TABLE t", "drop"],
    ["INSERT INTO t VALUES (1) /*!50000 ; DROP TABLE t */", "other"],
  ])("asks about %s", (sql, risk) => expect(assessSql(sql)).toContain(risk));
});

it("highlights without changing the SQL", () => {
  const sql = "SELECT \"a\", '名字' FROM t -- x\nWHERE b > 1.5e3 AND c = $tag$ it's $tag$";
  expect(highlightSql(sql).map((token) => token.text).join("")).toBe(sql);
});

describe("charts", () => {
  const rows = [["2026-01-01T08:00:00Z", "a", "10.5", 1], ["2026-01-02T09:00:00Z", "b", "2", 2], ["2026-01-02T10:00:00Z", "a", null, 3], ["2026-01-09T10:00:00Z", "a", "1", 4]];
  const all = [0, 1, 2, 3];

  it("groups by category, largest first, and ignores NULL in averages", () => {
    expect(chartPoints(rows, all, { type: "bar", x: 1, aggregate: "avg", y: 2 }, "text")).toEqual({ labels: ["a", "b"], values: [5.75, 2], hidden: 0 });
  });
  it("combines times into days in order", () => {
    expect(chartPoints(rows, all, { type: "line", x: 0, aggregate: "count", y: null }, "time")).toEqual({ labels: ["2026-01-01", "2026-01-02", "2026-01-09"], values: [1, 2, 1], hidden: 0 });
  });
  it("never adds up ids", () => {
    const columns = [{ name: "customer_id", type: "int4" }, { name: "amount", type: "numeric(12,2)" }, { name: "span", type: "interval" }];
    const kinds = columns.map((column, index) => columnKind(column, [["1", "2", "3"]], index));
    expect(kinds).toEqual(["number", "number", "text"]);
    expect(columns.map((column, index) => isMeasure(column, kinds[index]!))).toEqual([false, true, false]);
    expect(suggestChart(["text", "number"], [1])).toEqual({ type: "bar", x: 0, aggregate: "sum", y: 1 });
  });
});

it("exports values that contain separators, quotes and duplicate names", () => {
  const table = { columns: ["id", "id", "note"], rows: [[1, 2, 'a,"b"\n|c'], [3, null, "x"]] };
  expect(exportRows(table, "csv")).toBe('id,id,note\r\n1,2,"a,""b""\n|c"\r\n3,,x');
  expect(JSON.parse(exportRows(table, "json"))[0]).toEqual({ id: 1, id_2: 2, note: 'a,"b"\n|c' });
  expect(exportRows(table, "markdown")).toContain('| 1 | 2 | a,"b" \\|c |');
});

it("keeps the model's preview small", () => {
  const result = { columns: [{ name: "a", type: "text" }], rows: Array.from({ length: 500 }, () => ["x".repeat(5_000)]), affectedRows: 0, executionMs: 1, truncated: false, error: null };
  expect(JSON.stringify(previewResult(result)).length).toBeLessThan(13_000);
});

it("has the same texts and placeholders in both languages", () => {
  const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/gu)].map((match) => match[1]).sort();
  expect(Object.keys(zh)).toEqual(Object.keys(en));
  for (const [key, text] of Object.entries(en)) expect(placeholders((zh as Record<string, string>)[key]!), key).toEqual(placeholders(text));
});

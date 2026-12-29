import { expect, it } from "vitest";
import { toPlan } from "../src/plan-tree";

it("keeps the PostgreSQL plan tree with costs and conditions", () => {
  const plan = toPlan({
    summary: { has_full_scan: true, nodes: [{ operation: "ignored" }] },
    raw_plan: [
      {
        Plan: {
          "Node Type": "Hash Join",
          "Total Cost": 75.6,
          "Plan Rows": 1638,
          "Hash Cond": "(o.customer_id = c.id)",
          Plans: [{ "Node Type": "Seq Scan", "Relation Name": "orders", "Total Cost": 42.38, "Plan Rows": 1638 }],
        },
      },
    ],
  });
  expect(plan.fullScan).toBe(true);
  expect(plan.nodes).toEqual([
    {
      operation: "Hash Join",
      relation: null,
      detail: "Hash Cond: (o.customer_id = c.id)",
      cost: 75.6,
      rows: 1638,
      children: [{ operation: "Seq Scan", relation: "orders", detail: null, cost: 42.38, rows: 1638, children: [] }],
    },
  ]);
});

it("falls back to DBX's normalized node list for other engines", () => {
  const plan = toPlan({
    summary: { has_full_scan: false, nodes: [{ operation: "SEARCH", relation: "orders", detail: "USING PRIMARY KEY" }] },
    raw_plan: [{ id: 2, detail: "SEARCH orders" }],
  });
  expect(plan.nodes).toEqual([
    { operation: "SEARCH", relation: "orders", detail: "USING PRIMARY KEY", cost: null, rows: null, children: [] },
  ]);
});

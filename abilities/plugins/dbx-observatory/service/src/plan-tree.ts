import type { ExplainResponse, PlanNode } from "./contract";

type JsonRecord = Record<string, unknown>;

const record = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const number = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const DETAIL_KEYS = ["Index Name", "Index Cond", "Hash Cond", "Merge Cond", "Join Filter", "Filter", "Sort Key", "Group Key"];

function fromPostgres(plan: JsonRecord): PlanNode {
  const details = DETAIL_KEYS.flatMap((key) => {
    const value = plan[key];
    if (value === undefined) return [];
    return [`${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`];
  });
  return {
    operation: text(plan["Node Type"]) ?? "Unknown",
    relation: text(plan["Relation Name"]),
    detail: details.length > 0 ? details.join(" · ") : null,
    cost: number(plan["Total Cost"]),
    rows: number(plan["Plan Rows"]),
    children: (Array.isArray(plan.Plans) ? plan.Plans : []).map(record).filter((item) => item !== null).map(fromPostgres),
  };
}

/** PostgreSQL plans keep their tree; other engines use the flat node list DBX already normalizes. */
export function toPlan(value: unknown): ExplainResponse {
  const raw = record(value);
  const summary = record(raw?.summary);
  const postgres = record(record(Array.isArray(raw?.raw_plan) ? raw.raw_plan[0] : null)?.Plan);
  const flat = (Array.isArray(summary?.nodes) ? summary.nodes : []).flatMap((item): PlanNode[] => {
    const node = record(item);
    if (!node) return [];
    return [
      {
        operation: text(node.operation) ?? "Unknown",
        relation: text(node.relation),
        detail: text(node.detail),
        cost: number(node.estimated_cost ?? node.cost),
        rows: number(node.estimated_rows ?? node.rows),
        children: [],
      },
    ];
  });
  return {
    fullScan: summary?.has_full_scan === true,
    nodes: postgres ? [fromPostgres(postgres)] : flat,
    warnings: (Array.isArray(raw?.warnings) ? raw.warnings : []).filter((item): item is string => typeof item === "string"),
  };
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { useEffect, useState, type ReactElement } from "react";
import type { ExplainRequest, ExplainResponse, PlanNode, ServiceFailure } from "../../../../service/src/contract";
import { toFailure, type DbxApi } from "../../../domain/dbx-client";
import { FailureNote } from "../../../shared/components/failure-note";

const isScan = (operation: string): boolean => /seq scan|full|table scan|^scan$/iu.test(operation);

/** What a step adds itself: engines report costs that include the children. */
function ownCost(node: PlanNode): number | null {
  return node.cost === null ? null : Math.max(0, node.cost - node.children.reduce((sum, child) => sum + (child.cost ?? 0), 0));
}

/** Not the root's cost: with LIMIT a child can cost more than its parent. */
function sumOwnCosts(nodes: readonly PlanNode[]): number {
  return nodes.reduce((sum, node) => sum + (ownCost(node) ?? 0) + sumOwnCosts(node.children), 0);
}

function PlanStep({ node, total, depth }: { node: PlanNode; total: number; depth: number }): ReactElement {
  const { t } = useTranslation();
  const own = ownCost(node);
  const share = own === null || total <= 0 ? null : own / total;
  return (
    <li>
      <div className="flex items-center gap-3 rounded-lg px-3 py-1.5 hover:bg-foreground/[0.04]" style={{ marginLeft: depth * 20 }}>
        <span className="min-w-0 flex-1">
          <span className={`font-mono text-[12.5px] font-medium ${isScan(node.operation) ? "text-amber-600 dark:text-amber-400" : ""}`}>
            {node.operation}
          </span>
          {node.relation ? <span className="font-mono text-[12.5px] text-sky-600 dark:text-sky-400"> {node.relation}</span> : null}
          {node.detail ? <span className="block truncate font-mono text-[11px] text-muted-foreground" title={node.detail}>{node.detail}</span> : null}
        </span>
        {node.rows === null ? null : (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{t("plan.rows", { count: node.rows })}</span>
        )}
        {share === null ? null : (
          <span className="flex w-28 shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.08]">
              <span className={`block h-full rounded-full ${share > 0.5 ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${share * 100}%` }} />
            </span>
            <span className="w-8 text-right">{Math.round(share * 100)}%</span>
          </span>
        )}
      </div>
      {node.children.length > 0 ? (
        <ul>{node.children.map((child, index) => <PlanStep key={index} node={child} total={total} depth={depth + 1} />)}</ul>
      ) : null}
    </li>
  );
}

/** Estimated plan, loaded when the tab opens. The query itself is not run. */
export function PlanView({ api, request }: { api: DbxApi; request: ExplainRequest }): ReactElement {
  const { t } = useTranslation();
  const [state, setState] = useState<{ plan?: ExplainResponse; error?: ServiceFailure }>({});
  const { connectionId, sql, database } = request;
  useEffect(() => {
    let current = true;
    setState({});
    api.explain({ connectionId, sql, database }).then(
      (plan) => current && setState({ plan }),
      (error: unknown) => current && setState({ error: toFailure(error) }),
    );
    return () => {
      current = false;
    };
  }, [api, connectionId, sql, database]);

  if (state.error) return <FailureNote error={state.error} />;
  if (!state.plan) return <p className="px-4 pb-5 pt-2 text-[12px] text-muted-foreground">{t("plan.loading")}</p>;
  const { nodes, fullScan } = state.plan;
  const total = sumOwnCosts(nodes);
  return (
    <div className="px-1 pb-3">
      <p className="px-3 pb-2 text-[12px] text-muted-foreground">
        {t("plan.estimated")}
        {fullScan ? <span className="ml-2 text-amber-600 dark:text-amber-400">{t("plan.fullScan")}</span> : null}
      </p>
      {nodes.length === 0 ? (
        <p className="px-3 text-[12px] text-muted-foreground">{t("plan.empty")}</p>
      ) : (
        <ul>{nodes.map((node, index) => <PlanStep key={index} node={node} total={total} depth={0} />)}</ul>
      )}
    </div>
  );
}

import { useTranslation, type PluginToolCallSlotProps } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { isFailure, parsePayload, type SchemaPayload } from "../../../domain/tool-payload";
import { FailureNote } from "../../../shared/components/failure-note";
import { ToolCard } from "../../../shared/components/tool-card";
import type { CardDeps } from "../../../shared/state/card-deps";
import { TableBrowser } from "./table-browser";
import { TableStructure } from "./table-structure";

/** Replaces the plain tool line for `dbx_schema`. */
export function SchemaCard({ toolCall, deps }: PluginToolCallSlotProps & { deps: CardDeps }): ReactElement {
  const { t } = useTranslation();
  const title = t("tool.schema.label");
  if (toolCall.status === "pending") return <ToolCard title={title} busy meta={t("schema.loading")} />;
  const payload = parsePayload<SchemaPayload>(toolCall.result);
  if (!payload || isFailure(payload)) {
    const error = payload?.error ?? { code: toolCall.status === "cancelled" ? ("cancelled" as const) : ("unknown" as const), message: toolCall.result ?? "" };
    return <ToolCard title={title}><FailureNote error={error} /></ToolCard>;
  }
  const { connection, database, schema } = payload;
  const scope = {
    connectionId: connection.id,
    ...(typeof toolCall.args.database === "string" ? { database: toolCall.args.database } : {}),
    ...(typeof toolCall.args.schema === "string" ? { schema: toolCall.args.schema } : {}),
  };
  const describe = async (table: string) => {
    const response = await deps.api.schema({ ...scope, tables: [table] });
    return response.kind === "details" ? (response.tables[0] ?? null) : null;
  };
  const count = schema.kind === "databases" ? schema.databases.length : schema.kind === "matches" ? schema.matches.length : schema.tables.length;
  return (
    <ToolCard title={title} connection={connection} database={database} meta={t(`schema.count.${schema.kind}`, { count })}>
      {schema.kind === "details" ? (
        <div className="grid gap-2 px-3 pb-3">{schema.tables.map((table) => <TableStructure key={table.name} table={table} />)}</div>
      ) : null}
      {schema.kind === "tables" ? <TableBrowser tables={schema.tables} describe={describe} /> : null}
      {schema.kind === "matches" ? (
        <TableBrowser
          tables={[...new Set(schema.matches.map((match) => match.table))].map((name) => ({
            name,
            type: "TABLE",
            comment: schema.matches.filter((match) => match.table === name).map((match) => match.hit).join(", "),
          }))}
          describe={describe}
        />
      ) : null}
      {schema.kind === "databases" ? (
        <ul className="flex flex-wrap gap-1.5 px-3 pb-3 font-mono text-[12px]">
          {schema.databases.map((name) => <li key={name} className="rounded-lg bg-foreground/[0.05] px-2.5 py-1">{name}</li>)}
        </ul>
      ) : null}
    </ToolCard>
  );
}

# DBX Database

Lets the Vetta Agent query and change the databases configured in [DBX](https://github.com/t8y2/dbx), and renders the results as interactive cards in the conversation. The plugin id stays `dbx-observatory` so existing installs update in place.

## How it works

```text
Agent tool (renderer) -> local service (service/dbx-service.cjs) -> dbx-mcp (stdio) -> database
        |                                                             uses DBX's own connections and policy
        +-> tool-call slot: the card in the conversation
```

| Tool | dbx-mcp tool | Card |
| --- | --- | --- |
| `dbx_connections` | `dbx_list_connections` | none |
| `dbx_schema` | `dbx_list_tables`, `dbx_get_schema_context`, `dbx_search_schema`, `dbx_list_databases` | structure browser |
| `dbx_query` | `dbx_query` (rejects writes itself) | table, chart, plan, SQL |
| `dbx_execute` | `dbx_execute_query` | confirmation, then the outcome per statement |

## Writes

- `ApprovalGate` holds `dbx_execute` until the user clicks Run. The user can edit the SQL first; the Agent is told what actually ran.
- Connections listed in `autoRunConnectionIds` skip the question for ordinary writes. `assessSql` finds DDL, privileges, missing `WHERE` and anything it does not recognize; those always ask.
- DBX's own MCP policy still applies. The plugin never sets `DBX_MCP_ALLOW_WRITES`, because that would override what the user chose in DBX.
- A write that got no answer is reported as `write_outcome_unknown` and is never retried.

## Data

- The service keeps no results or SQL on disk. It stores `settings.json` only (`dbxMcpPath`, `autoRunConnectionIds`).
- The tool result saved with the conversation holds up to 50 preview rows. Full results (up to 1,000 rows) stay in memory until Vetta restarts; the card then offers to run the query again.
- Starting 0.2.0 deletes the metric history collected by 0.1.0.

## Development

```bash
npm install --ignore-scripts
npm run check && npx vitest run
npm --prefix service ci --ignore-scripts
npm run check:service && npm run test:service
npm run build:service   # after changing service/src; also updates the digest in plugin.json
npm run build && npm run validate
```

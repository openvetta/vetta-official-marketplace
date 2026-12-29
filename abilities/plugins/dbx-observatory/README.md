# DBX Observatory

Read-only MySQL, MariaDB and PostgreSQL observability for Vetta Desktop, using the connections
you already configured in [DBX](https://github.com/t8y2/dbx).

The plugin never talks to a database directly and never stores credentials. It asks the local
`dbx-mcp` process (shipped with DBX) to run a fixed set of read-only statements against the
connections you enable, keeps the results on this computer, and shows them in a workspace view
plus five read-only Agent tools.

## Requirements

- DBX installed on the same machine, with its MCP server enabled and allowed to list connections.
- A MySQL, MariaDB or PostgreSQL connection in DBX.
- Vetta running. Collection stops when Vetta is fully quit; history resumes on the next launch.

## Architecture

- **UI (`src/`)**: one workspace view (`observatory`) with overview, details, alerts and settings
  tabs. The view polls the local service every 30 s while visible; it never queries a database
  itself.
- **Service (`service/`, bundled to `service/dbx-service.cjs`)**: a `host-node` process declared in
  `plugin.json`. It owns the scheduler, the history files, the alert rules and the stdio
  JSON-RPC client for `dbx-mcp`. Every collection round runs fixed, read-only statements built in
  `service/src/metrics/`; `service/src/metrics/privacy.ts` normalizes query templates and strips
  literals before anything is written to disk.
- **Agent tools (`src/tools/`)**: `overview`, `series`, `slow_queries`, `capacity` and `blocking`.
  Each only calls a read endpoint of the local service; none of them call `sampleNow`,
  `updateSettings` or `connections(refresh)`.
- **Skill (`agent/skills/dbx-observatory/SKILL.md`)**: tells the Agent which tool to use for which
  question and how to report stale, missing or undetermined data.

```text
plugin.json                 identity, permissions, the bundled service and its SHA-256
ability.json                marketplace card metadata (icon, detail pages)
presentation/detail.json / presentation/detail.zh.json English / Chinese detail pages
src/
  index.tsx                 activation: service client, reminders, workspace view, Agent tools
  domain/                   renderer-side service client and wire types
  features/workbench/       workspace UI (components, hooks, services)
  tools/                    Agent tool registrations and their assessment helpers
  shared/                   formatting, i18n helpers, small shared components
  test/                     all plugin tests
agent/skills/               the bundled skill
service/
  src/                      host-node service sources (collector, sampler, history, alerts, HTTP)
  test/                     service tests and the fake dbx-mcp fixture
  dbx-service.cjs           built bundle, committed so the marketplace package can pin it
locales/                    runtime i18n catalogs (en, zh)
```

## Data and privacy

- Database credentials stay in DBX. The plugin only gets a connection id and the read-only result
  of its own statements.
- Query text is never stored raw: templates are normalized and truncated to 300 characters before
  they are written (`service/src/metrics/privacy.ts`).
- Error messages are sanitized (`sanitizeErrorMessage`) so connection strings, passwords and bearer
  tokens never reach the UI, the Agent or the history files.
- History lives in the service's private data directory (`VETTA_SERVICE_DATA_DIR`), one JSONL file
  per connection and UTC day, pruned by the retention setting (default 7 days).
- The plugin does not read `~/.vetta`, DBX's own data directory, or any credentials of the user.

## DBX MCP call budget

Each collection round calls `dbx-mcp` (`dbx_query`, occasionally `dbx_list_connections`). These
calls land in DBX's MCP call history and there is no way to switch that off. With the default
5-minute interval one enabled connection uses roughly 432 calls per day (MySQL) to 456
(PostgreSQL) — the settings page shows the live estimate. Slow queries run every 15 minutes,
capacity every hour, the replication probe every hour. If DBX's MCP history limit is small, raise
it in DBX under **Settings → Data**.

## Supported engines

| Engine | Status |
| --- | --- |
| MySQL 8.0 | Tested |
| PostgreSQL 16 | Tested |
| MySQL 5.7 | Same documented queries, not tested against a real server |
| MariaDB | Same documented queries, not tested against a real server |
| Other PostgreSQL versions | Same documented queries, not tested against a real server |
| Kingbase, Redis, MongoDB, SQLite | Not supported (shown as unsupported, never collected) |

PostgreSQL slow queries need the `pg_stat_statements` extension, preloaded and readable. Without
it every other metric still works and the workspace lists the limitation instead of hiding it.

## Development

```bash
cd abilities/plugins/dbx-observatory
npm install --ignore-scripts
npm run check          # tsc --noEmit for the plugin
npm run check:service  # tsc for the service
npm test               # vitest for the plugin, then the service suite
npm run build          # vite build (also copies the pinned service bundle into dist/assets)
npm run validate       # vetta-plugin validate
```

The service is built separately and pinned by digest:

```bash
npm run build:service                 # bundles service/src, writes service/dbx-service.cjs, updates SHA-256 in plugin.json
node scripts/build-service.mjs --check # fails when the committed bundle or the pinned digest is stale
```

`dist/`, `release/` and `node_modules/` are not committed; the marketplace CI builds the package
from source and checks the bundle digest.

## Version rules

The plugin version lives in `plugin.json`, `package.json`, `package-lock.json` and `ability.json`,
and must match the marketplace entry. Raise it once per batch of distribution changes, not per
commit; see the repository `AGENTS.md`. Never reuse a published version.

## Troubleshooting

- **`dbx-mcp wasn't found`** — install DBX, turn on MCP there, or set the dbx-mcp path in the
  plugin's Settings → Advanced.
- **`DBX didn't allow the connection`** — DBX's MCP permissions refused the request; allow Vetta to
  access connections in DBX.
- **Slow queries missing on PostgreSQL** — the `pg_stat_statements` extension is missing or not
  preloaded; the workspace states which one.
- **Values show `—`** — that metric could not be read this round. It is never reported as 0.
- **Trend line breaks** — Vetta was closed or a round failed; the gap is intentional.

## Naming

The DBX name and icon (assets/icon.png) describe which client this plugin reads from. This is an
independent Vetta plugin and is not made or endorsed by DBX.

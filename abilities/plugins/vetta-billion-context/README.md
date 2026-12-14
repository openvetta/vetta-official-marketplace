# Billion Context for Vetta

This plugin runs the open-source [billion-context](https://github.com/ranxianglei/billion-context) compression proxy
as a Vetta-managed local service. For every upstream you add, it publishes a model provider that routes through the
proxy, so you can pick "your model, via Billion Context" in the model picker and get context compression on long
sessions.

> **Attribution.** Context compression is provided by
> [billion-context](https://github.com/ranxianglei/billion-context) and
> [acp-kernel](https://github.com/ranxianglei/acp-kernel), open-source projects by ranxianglei, licensed under MIT with
> an attribution term. Their license text ships in [`LICENSE`](LICENSE) and inside the service archive
> (`LICENSE-billion-context`).

## How it works

- **Service.** `plugin.json` declares one `host-node` service (`proxy`). Vetta runs the bundled entry
  `service/node_modules/billion-context/dist/index.js` with its own managed Node, on a loopback port it assigns at
  every start. The proxy uses the built-in `node:sqlite`; there are no native dependencies.
- **Routing.** An upstream with base URL `https://api.example.com/v1` is published as the provider base URL
  `http://127.0.0.1:<port>/bili/https://api.example.com/v1`. The API key passes through untouched. Supported wire
  protocols: OpenAI Chat Completions, OpenAI Responses, Anthropic Messages and Google Gemini.
- **Pure proxy mode.** The proxy adds its own tools (`compress`, `decompress`, `search_context`, ...) and handles the
  model's calls to them itself. This plugin registers no agent tools and sends no `x-bili-plugin` header. Vetta keeps
  every message of the conversation; only the request that reaches the upstream is shortened.
- **Providers.** Each upstream becomes one owned provider (`vetta-billion-context.<id>`) named
  `<name> · Billion Context` with `contextManagement: "external"` (Plugin API 2.19.0), so Vetta skips its own
  automatic compaction for it. The full owned set is rebuilt on activation, after every edit, and whenever the service
  becomes ready or its address changes.
- **Context windows.** A gateway's model names are opaque to the proxy, so the windows and output limits you enter are
  written into the proxy's config under `providers.<base URL>.models.<id>.{context,output}`. The service restarts
  when that file changes.
- **Storage.** API keys live in the host credential vault (`ctx.secrets`). Everything else is plugin storage
  (`upstreams.json`, `settings.json`). The proxy's config, data, state and cache all live under the service's own data
  and cache directories; nothing is written to your home directory.

## The service archive

`service/billion-context-service.zip` is built from the lockfile-pinned `service/` project (`billion-context@0.1.219`):

```bash
npm run build:service                    # npm ci --ignore-scripts --omit=optional, then zip and pin
node scripts/build-service.mjs --check   # confirm the committed archive matches the lockfile
```

The archive has fixed entry order, timestamps and modes, no symlinks and no `.bin`. Its SHA-256 is pinned for every
platform in `plugin.json`. The plugin verifies it before calling `ctx.services.install`, and the host verifies it
again. To upgrade billion-context, change `service/package.json`, refresh the lockfile, run `npm run build:service`,
bump `runtime.version` in `plugin.json` and re-check the switches below.

## Runtime switches

The marketplace pins every byte, so the proxy must not update itself or fetch components. These are set in the service
environment (`plugin.json`) and again in the generated config (`src/domain/proxy-config.ts`):

| Behaviour in billion-context | Switch |
| --- | --- |
| npm version checks and self-update | `--no-auto-update`, `ACP_AUTO_UPDATE=0`, `autoUpdate: false` |
| Critical-defect advisory watcher (can force-install a version) | `BILI_ADVISORY_CHECK=0`, `advisoryCheck: false` |
| Release-notes feed | `BILI_RELEASE_NOTES_CHECK=0`, `releaseNotesCheck: false` |
| SQLite engine self-download | `BILI_SQLITE_AUTO_DOWNLOAD=0`, `storage.sqliteAutoDownload: false` |
| Remote announcement feed (no off switch) | `BILI_ANNOUNCEMENTS_URL` points at the proxy's own loopback port, which answers 404 |
| Scan of other clients' plugin registries in your home directory | `BILI_CONFLICT_SCAN=0` |

Not switchable, and verified by tracing outbound connections (`dns.lookup`, `net.connect`, `fetch`) of the packaged
service with the switches above:

- At startup the proxy reads the public models.dev catalog (`https://models.dev/catalog.json`, cached for 24 hours) to
  size and price known models, and falls back to the snapshot it ships.
- Opening its dashboard calls `/__bili/changelog` and `/__bili/blog`, which read GitHub release metadata and blog
  posts (`api.github.com`, `raw.githubusercontent.com`) for display.

These are data reads. No executable content is downloaded and nothing is installed.

## Development

```bash
npm install
npm run check && npm test && npm run build
```

`npx vetta-plugin-cli docs` prints the SDK manual. See `AGENTS.md` for the plugin's rules.

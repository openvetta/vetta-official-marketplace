# Billion Context for Vetta

This plugin runs the open-source [billion-context](https://github.com/ranxianglei/billion-context) compression proxy
as a Vetta-managed local service. It lists the model providers you already set up in Vetta, each with a switch. While a
provider's switch is on, its requests go through the proxy, which compresses long sessions before they reach the model.
Nothing is added to the model picker, and there is nothing to type in.

> **Attribution.** Context compression is provided by
> [billion-context](https://github.com/ranxianglei/billion-context) and
> [acp-kernel](https://github.com/ranxianglei/acp-kernel), open-source projects by ranxianglei, licensed under MIT with
> an attribution term. Their license text ships in [`LICENSE`](LICENSE) and inside the service archive
> (`LICENSE-billion-context`).

## How it works

- **Service.** `plugin.json` declares one `host-node` service (`proxy`). Vetta runs the bundled entry
  `service/node_modules/billion-context/dist/index.js` with its own managed Node, on a loopback port it assigns at
  every start. The proxy uses the built-in `node:sqlite`; there are no native dependencies.
- **Providers and switches.** `ctx.models.listGatewayProviders()` (permission `models.gateway`) returns the providers
  Vetta can route: API-key providers on OpenAI Chat Completions, OpenAI Responses or Anthropic Messages. Google Gemini
  and subscription logins are not listed. Switching one on calls
  `setProviderGateway(id, { service: "proxy", path: "/bili/{baseUrl}", contextManagement: "external" })`. Vetta asks the
  user to confirm the first time per provider, persists the switch, and replaces `{baseUrl}` with each model's base URL,
  so a request to `https://api.example.com/v1` goes to `http://127.0.0.1:<port>/bili/https://api.example.com/v1`.
- **API keys.** Vetta keeps them. Plugin code never reads a key; the key travels as a request header through the local
  proxy to the provider, unchanged.
- **When the service is down.** Vetta routes a switched-on provider through the proxy only while the service is
  `ready`. Otherwise requests go straight to the provider and Vetta's own compaction resumes. The workspace view shows
  this as "on, but the service is stopped".
- **Pure proxy mode.** The proxy adds its own tools (`compress`, `decompress`, `search_context`, ...) and handles the
  model's calls to them itself. This plugin registers no agent tools and sends no `x-bili-plugin` header. Vetta keeps
  every message of the conversation; only the request that reaches the provider is shortened.
- **Context windows.** A provider's model names are opaque to the proxy, so the window and output limit Vetta reports
  for every listed model, switched on or not, are written into the proxy's config under
  `providers.<base URL without trailing slash>.models.<id>.{context,output}`. The plugin re-reads the provider list every
  few seconds while the service runs or a plugin page is open, and when the config text changes it rewrites the file and
  calls `POST /__bili/config/reload`; the proxy picks the change up without a restart.
- **Starting and stopping.** Switching a provider on installs and starts the service if needed. When Vetta starts the
  plugin, the service starts again if any provider is switched on, unless the user pressed Stop; Start, or switching a
  provider on, clears that. The flag is the only thing in plugin storage (`settings.json`). The proxy's config, data,
  state and cache all live under the service's own data and cache directories; nothing is written to your home
  directory.
- **Surfaces.** A workspace view (sidebar entry "Billion Context") holds the service controls, the provider switches and
  the activity: totals and the eight most recent sessions from `GET /__bili/overview`, refreshed every few seconds only
  while the view is on screen, plus a link to the proxy's full dashboard. The ability page shows one status line and a
  button that opens the view.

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

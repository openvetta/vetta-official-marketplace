# GitHub Workbench

A Vetta plugin that turns GitHub into a to-do list and hands any item to the AI with its context.

## Requirements

- Vetta Desktop 0.6.32 or later
- [GitHub CLI](https://cli.github.com/) installed and signed in (`gh auth login`). The plugin runs `gh` with your login; it never reads or stores a token.

## Surfaces

| Surface | What it does |
| --- | --- |
| **GitHub** page (sidebar) | *Needs me* (review requests, my PRs with failing CI / requested changes / approval, mentions, assignments), *Board* of the configured scope with filters, *Repository* view that browses any repository's issues and PRs (open / closed / merged, label / assignee / author / text filters, paged), *Community* queue (outside contributors, stale items). Detail pane with checks, reviews, files and comments. Sidebar badge = number of items that need you. |
| **GitHub** activity tab | Shown in conversations whose folder is a GitHub clone: repository stats (stars, forks, watchers, open issues / PRs, discussions, language, license, latest release, last push), the current branch's PR with its checks, prompts to fix CI / address review / draft a PR (inserted into the input, not sent), and every issue and PR of the repository: open, closed or all, with search, a filter popover (type, label, assignee incl. *nobody*, sort, opened by me) and *Load more*. Clicking an item opens a large preview dialog with Markdown-rendered description and comments, AI prompts for this conversation and *Open in workbench*. In standalone mode (Vetta versions with Plugin API 2.26) the same content is laid out for a full page: the list with its filters on the left, the branch and repository cards in a fixed column on the right. |
| `github_inbox` Agent tool | Returns the same to-do summary to the AI, e.g. for "what needs me on GitHub?" or a scheduled morning digest. |

## Hand-offs

*Review with AI*, *Fix CI*, *Address review* and *Draft a reply* on PRs, and *Diagnose*, *Draft a reply* and *Resolve* on issues (under "Let Vetta"), open a new conversation in the repository's local clone and send a brief with the item's link, author, branch, size, CI state and failing checks. Every brief tells the AI to produce drafts and wait for confirmation before posting, approving, merging, committing or pushing.

Hand-offs always run inside a clone of the item's own repository — never in another repository's folder. Lookup order: the remembered folder (if it still is a clone of that repository) → a scan of Settings → *Code folders* → a guide dialog where the user either points at the existing clone (verified with `git remote`; a clone of a different repository is refused with the reason) or lets the workbench run `gh repo clone` into a chosen parent folder. The chosen folder is remembered; folders of conversations opened in a clone are learned automatically. A toast confirms which folder the conversation started in.

## Markdown

Descriptions and comments are rendered as GitHub-flavoured Markdown (tables, task lists, `<details>`, images). Raw HTML is sanitized with GitHub's allow-list; links open in the browser.

## Write actions

Comment, approve, request changes, mark ready, merge, add labels, close and reopen run a single `gh` command after the user confirms a dialog showing that exact command. Options appear according to your repository permission (`viewerPermission`).

## Data and refresh

- One inbox refresh is a single GraphQL query (about 5 rate-limit points).
- Repository lists load 25 items per page, only when shown. Typing is debounced, results are cached in memory for a minute and shared between the side panel and the workbench, and only the default *Open* list is refreshed in the background (while visible). Closed and filtered lists never poll. GitHub search returns at most 1,000 results per query; the list says so and suggests narrowing the filters.
- Failures are sorted into offline, timeout, rate limit, not found, no access and not signed in, each with its own explanation, a retry button and the raw message under *Technical details*. A failed refresh keeps the previous result on screen with a notice.
- Background refresh defaults to every 5 minutes (Settings → *Updates*, can be turned off); new items needing you raise a toast.
- Settings and the last result are kept in the plugin's private storage (`~/.vetta/plugin-data/gh-workbench/`).

## Permissions

| Permission | Why |
| --- | --- |
| `ui.slot.workspace-view`, `ui.slot.activity-tab` | The GitHub page and the side-panel tab |
| `ui.slot.global` | The item preview dialog opened from the side panel (panel tabs may not open window-level dialogs themselves) |
| `agent.command.run` (`gh`, `git`, `find`) | Read GitHub through `gh`, detect clones with `git remote` and check folders with `git`, scan code folders with `find` (macOS / Linux only; Windows' `find.exe` is a text search, so scanning is hidden there and clones are learned from conversations or picked once) |
| `agent.session.write` | Start hand-off conversations and fill the input |
| `agent.tools.register`, `agent.toolHandler.execute` | The `github_inbox` tool |
| `storage.read`, `storage.write` | Settings, clone map, last result |
| `shell.openExternal` | Open items and check runs in the browser |

## Development

```bash
npm install
npm run check && npm test && npm run build
npx vetta-plugin-cli add .        # install the built package into the running Vetta
```

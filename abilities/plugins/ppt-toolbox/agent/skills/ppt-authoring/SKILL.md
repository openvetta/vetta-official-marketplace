---
name: ppt-authoring
description: Author and revise PowerPoint decks through the PPT Toolbox Deck standard (ppt-deck/v1). Use when creating a .pptx, turning an outline or notes into slides, restructuring an existing deck that has a .deck.json, or reviewing a deck's content page by page. Not for Word, Excel, PDF or image deliverables.
---

# Authoring decks with the PPT Toolbox

One JSON object — the Deck — is the source of truth. `ppt_create` compiles it into a `.pptx` and writes `<name>.deck.json` beside the file. `ppt_read` returns that same object. `ppt_edit` applies small operations and recompiles.

## The Deck

```json
{
  "title": "Deck title",
  "subtitle": "optional one line",
  "footer": "optional running footer",
  "pageNumbers": true,
  "size": "16:9",
  "theme": "ember",
  "slides": [ { "layout": "cover", "title": "…" } ]
}
```

- `size`: `16:9` (default) or `4:3`.
- `theme`: `ember` (warm red, default), `graphite`, `ocean`, `forest`, `plum`, `sand`, `midnight` (dark), or an override object on a built-in, e.g. `{ "base": "ocean", "accent": "#112233" }`. Overridable keys: `base`, `background`, `surface`, `ink`, `muted`, `accent`, `accentSoft`, `hairline`, `font` (`sans` / `serif` / `mono`).
- `footer`: small running text at the bottom; defaults to the deck title. `pageNumbers: false` hides the page counter.
- `slides`: 1–80 pages. Put the entire deck here; do not split one presentation across tool calls.

### Layouts

| layout | required | optional | use for |
| --- | --- | --- | --- |
| `cover` | `title` | `eyebrow`, `subtitle`, `meta` | title page |
| `section` | `title` | `number`, `subtitle` | chapter divider |
| `bullets` | `title`, `bullets` | `eyebrow` | the main body: 1–12 points |
| `columns` | `title`, `columns` (2–3) | `eyebrow` | comparison, options, before/after |
| `quote` | `quote` | `attribution` | one sentence worth pausing on |
| `table` | `columns`, `rows` | `title`, `eyebrow` | figures with a header row (2–8 columns, ≤ 12 rows) |
| `image` | `path` | `title`, `caption`, `fit` (`contain` default, `cover`), `eyebrow` | one local image already in the project |
| `stats` | `items` (2–4 `{ value, label, detail? }`) | `title`, `eyebrow` | two to four headline numbers |
| `process` | `steps` (2–5 `{ title, detail? }`) | `title`, `eyebrow` | an ordered workflow |
| `cards` | `items` (2–4 `{ title, body?, tag? }`) | `title`, `eyebrow` | a few parallel ideas or features |
| `split` | `title`, `image`, `bullets` | `side` (`left` / `right`, default right), `caption`, `eyebrow` | image beside a short list |
| `chart` | `kind` (`bar` / `line` / `pie`), `categories` (2–12), `series` (1–3 `{ name, values }`) | `title`, `unit`, `caption`, `eyebrow` | numbers that should be seen as a shape |
| `gallery` | `images` (2–3 `{ path, caption? }`) | `title`, `eyebrow` | two or three pictures side by side |
| `closing` | `title` | `subtitle`, `meta` | thank-you / next step |

Bullets are either `"text"` or `{ "text": "…", "detail": "supporting line", "level": 0 | 1 }`.
Columns are `{ "heading": "…", "bullets": [...] }`. Table `rows` must all have the same width as `columns`; chart `series[].values` must match `categories` in length and count (a pie chart takes exactly one series, non-negative values).
Every slide may carry `notes` — what the presenter says, not what is on screen.

## Workflow

1. **Create.** Call `ppt_create` with `path` (e.g. `docs/kickoff.pptx`) and the whole `deck`. Never pass `overwrite: true` unless the user asked to replace that file.
2. **Read before revising.** `ppt_read` gives the deck plus an outline. Read it instead of guessing what the file contains.
3. **Edit surgically.** Use `ppt_edit` operations — `replace-slide`, `insert-slide`, `append-slide`, `delete-slide`, `move-slide`, `set-notes`, `set-theme`, `set-title`, `set-subtitle`, `set-size`. Change the page that needs changing; do not resend the whole deck to fix one bullet.
4. **Report** the path, page count, and anything the tool warned about.

## Rules that avoid bad decks

- A deck is an argument, not a document. One claim per page; if a page needs two headings, it is two pages.
- `bullets`: at most 6 per page, one line each, detail only when it adds evidence.
- The cover title is the promise of the talk. Do not repeat the file name.
- `stats`: numbers must be the point of the page, not decoration; three or four beats ten.
- `chart`: one message per chart; label the unit and, when it matters, the source in `caption`.
- Tables are for numbers the audience compares. If a cell needs a paragraph, it belongs in bullets.
- Images must already exist in the project; give a project-relative path. A missing image produces a warning and a placeholder rather than a failure.
- `notes` carries the explanation so the slide itself stays readable.
- Write in the user's language unless the deck is explicitly for another one.

## Boundaries

- A `.pptx` without `<name>.deck.json` was not made here. `ppt_read` still returns its text (and best-effort charts/tables), but regenerating it drops layout, images and animation. Explain that and get the user's agreement before passing `allowLossyImport: true`.
- Do not use the toolbox for spreadsheets, documents or PDFs; other toolboxes own those.
- The standard is validated, not best-effort: an invalid Deck returns field-level errors. Fix the fields and call again rather than trimming content silently.

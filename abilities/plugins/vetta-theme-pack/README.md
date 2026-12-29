# Vetta Theme Pack

Color themes, backgrounds and an ornament for Vetta, shipped as manifest data. The package carries no
code: the host reads what `plugin.json` declares directly, and nothing goes through `activate`.

Included palettes:

| Theme id | Label | Sides |
| --- | --- | --- |
| `github` | GitHub | light + dark |
| `nord` | Nord | light + dark |
| `ayu` | Ayu | light + dark |
| `tokyo-night` | Tokyo Night | light + dark |
| `dracula` | Dracula | light + dark |
| `one-dark-pro` | One Dark Pro | light + dark |
| `monokai` | Monokai | light + dark |
| `gruvbox` | Gruvbox | light + dark |
| `high-contrast` | High Contrast | light + dark |
| `zed` | Zed | light + dark |
| `christmas` | Winter Christmas | light + dark |

Winter Christmas comes with scenery. Selecting the theme also applies Christmas Eve to the new-session
page, Christmas Sweater to the chat page, and the Snow Globe through `pairing`; users can still pick each
one separately in Settings → Appearance:

| Id | Label | Kind |
| --- | --- | --- |
| `christmas-eve` | Christmas Eve | cover background, light + dark |
| `christmas-sweater` | Christmas Sweater | tiled texture, light + dark |
| `snow-globe` | Snow Globe | ornament |

## Layout

```text
plugin.json      # identity + themes[] / backgrounds[] / ornaments[] (no entry, no moduleFederation)
themes/*.json    # light / dark token subsets
images/          # background and ornament images
art/             # sources that render images/*.webp (not packed), see art/build.mjs
locales/         # %plugin.name%, %plugin.description% and theme labels
ability.json     # marketplace card and detail entry
presentation/    # detail page (English + zh) and its banner image
assets/icon.png  # card and plugin-list icon
```

`presentation/` is the directory `vetta-plugin pack` ships alongside `ability.json`, so a locally
installed build renders the same detail page as the marketplace listing.

## Commands

```bash
npm install
npx vetta-plugin validate   # manifest + theme token check
npx vetta-plugin pack       # release/vetta-theme-pack-<version>.vettapkg
```

There is no build step and no `dist/`: `npm run build` runs the same validation `pack` does.
Installing a local build: `npx vetta-plugin pack && npx vetta-plugin-cli add .`.

## Theme file rules

- Each file needs at least one of `light` / `dark`; a missing side falls back to Vetta's default palette.
- Tokens follow the host design tokens: `background`, `foreground`, `card`, `cardForeground`, `popover`,
  `popoverForeground`, `primary`, `primaryForeground`, `secondary`, `secondaryForeground`, `muted`,
  `mutedForeground`, `accent`, `accentForeground`, `destructive`, `destructiveForeground`, `border`,
  `input`, `inputBarBg`, `panel`, `ring`, `chart1`…`chart5`, plus `radius` and the `shadow2xs`…`shadow2xl` set.
- Colors must be hex or comma-form `rgb()` / `rgba()`. `oklch()`, `hsl()` and color names are rejected —
  the terminal and the charts parse these values themselves.
- A theme that sets `background` but skips `panel` / `inputBarBg` leaves two visibly unchanged regions.
- In `christmas`, `primary` is red, so `destructive` is orange to keep the two apart.
- `id` is recorded as `<plugin id>/<theme id>` in the user's selection. Renaming an existing id drops
  that user back to the default theme, so ids are stable contract.

## Limits

Fonts, terminal 16 colors, syntax highlighting, animated images and any component replacement are not
part of this format. Those live in `theme-sdk` UI themes, which load from `~/.vetta/themes` and are not
distributed through the marketplace.

`pairing` needs Plugin API 2.22.0, so this version installs on Vetta 0.6.70 and later. Older hosts stay on 1.2.0.

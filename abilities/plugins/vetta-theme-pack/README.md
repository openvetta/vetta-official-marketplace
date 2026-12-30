# Vetta Theme Pack

Color themes, backgrounds, an ornament and an app icon for Vetta, shipped as manifest data. The package carries no
code: the host reads what `plugin.json` declares directly, and nothing goes through `activate`.

Included palettes:

| Theme id | Label | Sides | Bubble |
| --- | --- | --- | --- |
| `github` | GitHub | light + dark | `#238636` |
| `nord` | Nord | light + dark | `#88c0d0` |
| `ayu` | Ayu | light + dark | `#e6b450` |
| `tokyo-night` | Tokyo Night | light + dark | `#3d59a1` |
| `dracula` | Dracula | light + dark | `#bd93f9` |
| `one-dark-pro` | One Dark Pro | light + dark | `#61afef` |
| `monokai` | Monokai | light + dark | `#a6e22e` |
| `gruvbox` | Gruvbox | light + dark | `#fb4934` |
| `high-contrast` | High Contrast | light + dark | `#595959` |
| `zed` | Zed | light + dark | `#373c46` |
| `opencode` | OpenCode | light + dark | `#2e2e2e` |
| `christmas` | Winter | light + dark | `#2c62c4` |

Selecting a theme also colors the user's chat bubbles through `pairing.bubble`. One color serves both light
and dark, so each theme uses its dark-side `primary` and `primaryForeground`, with four exceptions: `christmas`
(Winter) takes the deeper light-side blue so the bubble matches the cord on its app icon, `high-contrast` uses a gray
that keeps 7:1 text and stays visible on both a white and a black page, `zed` uses a quiet
slate (`#373c46`) from its dark surfaces, and `opencode` uses the gray that the
OpenCode desktop app puts behind user messages in dark mode.

`opencode` follows the v2 tokens of the OpenCode desktop app (`packages/desktop/apps/desktop/assets/theme.json`
in anomalyco/opencode, MIT, read at commit 4884744). Translucent borders are flattened to hex.

Winter comes with scenery. Selecting the theme also applies Snowy Cabin to the new-session page, Winter
Sweater to the chat page, the Snow Globe and the Winter Knit app icon through `pairing`; users can still pick
each one separately in Settings → Appearance:

| Id | Label | Kind |
| --- | --- | --- |
| `christmas-eve` | Snowy Cabin | cover background, light + dark |
| `christmas-sweater` | Winter Sweater | tiled texture, light + dark |
| `snow-globe` | Snow Globe | ornament |
| `winter-knit` | Winter Knit | app icon |

Up to 1.5.0 this theme was Winter Christmas. It keeps the `christmas*` ids, because a selection is stored by id
and a renamed one would drop its users back to the default look; only the labels, files and art changed.

## Layout

```text
plugin.json      # identity + themes[] / backgrounds[] / ornaments[] / appIcons[] (no entry, no moduleFederation)
themes/*.json    # light / dark token subsets
images/          # background and ornament images
icons/           # app icons: full-bleed 1024 px PNG, the host cuts the outline
art/             # sources that render images/*.webp (build.mjs) and icons/*.png (winter-knit-icon.py), not packed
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
- `id` is recorded as `<plugin id>/<theme id>` in the user's selection. Renaming an existing id drops
  that user back to the default theme, so ids are stable contract.

## Limits

Fonts, terminal 16 colors, syntax highlighting, animated images and any component replacement are not
part of this format. Those live in `theme-sdk` UI themes, which load from `~/.vetta/themes` and are not
distributed through the marketplace.

`pairing.bubble`, `pairing.appIcon` and `appIcons` need Plugin API 2.25.0, so this version installs on Vetta 0.6.78 and later. Vetta 0.6.70 to
0.6.77 stay on 1.4.0, and older hosts on 1.2.0.

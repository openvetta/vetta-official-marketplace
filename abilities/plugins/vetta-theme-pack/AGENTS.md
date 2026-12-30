<!-- vetta-guide-revision: 3 -->
# Vetta Theme Pack

Vetta 桌面插件工程（插件 id：`vetta-theme-pack`）。外观包，只有清单数据，没有运行时代码。

**本文件不讲规则，只告诉你去哪读。** 规则在手册里，手册随 SDK 升级；写在这里的任何一条都会
停在这个工程创建那天。两者冲突时一律以手册为准。

## 第一步：装依赖，找到手册

```bash
npm install
npx vetta-plugin-cli docs --check-latest
```

`vetta-plugin-cli` 是 `@vetta-org/plugin-cli` 的命令名，装完才在 `node_modules/.bin` 里；
没装就用全名 `npx @vetta-org/plugin-cli docs`。

## 第二步：读这两章

| 顺序 | 文件 | 为什么 |
| --- | --- | --- |
| 1 | `themes.md` | 本工程唯一的能力：`themes` / `backgrounds` / `ornaments` / `appIcons` 的字段与取值规则 |
| 2 | `manifest.md` | `plugin.json` 的身份、i18n `%key%`、以及「只带外观可以省略 `entry`」 |

改配色前先确认令牌名与颜色格式，`vetta-plugin validate` 会拒绝拼错的字段和不支持的颜色写法。

## 常用命令

```bash
npm run validate   # 清单 + 主题文件校验
npm run pack       # release/vetta-theme-pack-<version>.vettapkg
npm run build      # 与 validate 相同；本工程没有 dist/
```

## 边界

- 只含配色、背景、装饰件与应用图标。字体、终端 16 色、代码高亮、动图、自定义 CSS 都不在格式内。
- `themes` / `backgrounds` / `ornaments` / `appIcons` 的 `id` 发布后不要改：用户的选择按 `<插件 id>/<id>` 记录。
  「冬季主题」因此仍沿用 `christmas*` 的 id。
- `images/*.webp` 由 `art/` 渲染得到，改画面先改源文件再跑 `art/build.mjs`；
  `icons/winter-knit.png` 由 `art/winter-knit-icon.py` 渲染，命令写在文件开头。
- 新增主题时同步提升 `plugin.json`、`ability.json` 与 `package.json` 的 `version`，并更新
  `locales/*.json` 的标签键与市场条目里的简介。

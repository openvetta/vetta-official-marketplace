# 图表渲染（chart-renderer）

Agent 调用 `render_chart` 工具传入标准 Chart.js `type` / `data`（或 `charts` 数组，最多 4 个），
图表以卡片形式渲染在当前工具调用下方（`ui.slot.tool-call`），可导出 PNG。

- 随插件打包一个 `chart-renderer` skill（`agent/skills/`），约束 Agent 的调用格式与图表选型。
- 文案走插件 i18n（`locales/zh.json`、`locales/en.json`）；工具 name / description 面向 LLM，保持英文原文。
- 曾作为 Vetta Desktop 内置插件发布，0.6.43 起改由能力市场分发，插件 id 不变。

## 开发

```bash
npm install
npm run check
npm test
npm run build
```

`@vetta-org/ui` 通过 `hostUi: true` 由宿主单例提供。正式 `.vettapkg` 由市场 CI 构建，`dist/` 不提交。

# PPT 工具箱（ppt-toolbox）

按统一 Deck 标准（`ppt-deck/v1`）让 Agent 创建、读取、编辑演示文稿，并在应用内逐页预览。
交付物是两份文件：`<name>.pptx` 和旁边的 `<name>.deck.json` 源描述。

## 能力

- **`ppt_create`**：按 Deck 标准生成 `.pptx` 与 `.deck.json`；默认拒绝覆盖已有文件，缺失图片只告警并生成占位。
- **`ppt_read`**：读回 Deck 与逐页大纲；优先 `.deck.json`，外部 PPTX 走文本层导入（含表格、图表与备注）。
- **`ppt_edit`**：按页执行小操作（替换/插入/追加/删除/移动页面、备注、标题、主题、尺寸）后重新生成；外部 PPTX 必须明确同意 `allowLossyImport` 才会重排。
- **PPT 工具箱视图**（`ui.slot.workspace-view`）：扫描当前会话工作目录里的 `.pptx`，展示大纲并按 Deck 自己的配色逐页预览。
- **`ppt-authoring` Skill**：标准的完整字段表、工作流与写作约束。

## 统一标准

- 14 种版式：`cover` / `section` / `bullets` / `columns` / `quote` / `table` / `image` / `stats` / `process` / `cards` / `split` / `chart` / `gallery` / `closing`。
- 7 套内置配色（含深色 `midnight`），可用 `{ base, accent, … }` 覆写品牌色并自动推导派生色与对比度文字色。
- Deck 级 `footer` / `pageNumbers`，页面级 `eyebrow` / `notes`。
- 校验是纯函数，所有问题一次性带字段路径返回。

## 架构

```text
src/
├── index.tsx                         # 唯一装配入口：注入 runtime、注册工具与工作区视图
├── runtime.ts                        # 视图拿不到 ctx 时的宿主能力窄适配
├── domain/
│   ├── deck.ts / theme.ts            # 标准类型、校验、大纲与配色
│   ├── compile.ts / import.ts        # Deck→PPTX 编译、PPTX→Deck 读取
│   ├── operations.ts                 # 按页编辑操作
│   ├── files.ts                      # 路径与 base64 工具
│   └── deck-store.ts                 # 与宿主 fs 的唯一接缝
├── tools/                            # 三个 Agent 工具与统一注册
├── features/ppt-toolbox/
│   ├── components/                   # 视图、详情、预览卡片与布局正文
│   └── hooks/                        # 列表与选中稿件的异步状态机
├── shared/events/                    # 工具写完文件后通知视图刷新
└── style.css                         # Tailwind 入口（theme + utilities）
```

## 权限

| 权限 | 用途 |
| --- | --- |
| `ui.slot.workspace-view` | 注册「PPT 工具箱」工作区视图 |
| `agent.tools.register` / `agent.toolHandler.execute` | 注册并执行三个 Agent 工具 |
| `agent.skills.control` | 随包提供 `ppt-authoring` Skill |
| `fs.read` | 扫描项目、读回 `.pptx`/`.deck.json`、读取引用图片 |
| `fs.write` | 写出 `.pptx` 与 `.deck.json` |

## 开发

```bash
npm install
npm run check      # tsc --noEmit
npm test           # vitest run
npm run build      # Module Federation 产物（dist/ 不提交）
```

外部生成的 PPTX 只做文本层还原，版式、图片、动画与配色不会恢复；工具与 Skill 都会明确提示这一点。

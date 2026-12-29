# DBX 插件开发红线

只覆盖本目录。目录结构和测试约定见 [`docs/plugin-project-structure.md`](../../../docs/plugin-project-structure.md)，发布规则见仓库根 [`AGENTS.md`](../../../AGENTS.md)。

## 写入

- 能写的入口只有 `DbxApi.execute`，只由 `src/tools/execute-tool.ts` 在用户点「执行」后，或该连接已设为不询问且 `assessSql` 没有发现风险时调用。卡片里的重跑、执行计划都走只读接口。
- `assessSql` 宁可多问。新增语法时，看不懂的语句归为 `other`，不要归为无风险。
- 不设置 `DBX_MCP_ALLOW_WRITES`，也不想办法绕过 DBX 的高风险 SQL 拦截；这是用户在 DBX 里的选择。
- 写入请求发出后没有回应，一律报 `write_outcome_unknown`，不得重试，也不得说成失败。脚本中途失败时逐条显示，已生效的不能被说成没执行。

## 数据

- 不把查询结果或 SQL 写入磁盘和日志。完整结果只在 `ResultStore`（内存）里。
- 错误信息先经过 `sanitizeErrorMessage`。不读 DBX 的数据目录和系统钥匙串。
- 只加载了部分行时，表格、图表和给模型的说明都要写明不是全部。
- 大整数和小数以字符串传递，排序时不要转成会丢精度的数字。

## 界面

- `dbx_query`、`dbx_execute`、`dbx_schema` 的卡片用 `registerToolCallSlot`，必须先于工具注册。卡片会随会话滚动卸载，布局存在 `ResultStore` 里。
- 拖动时的浮层要 portal 到 `body` 并带 `data-vetta-plugin-root`，否则会偏移或丢样式。
- 不加分割线和描边卡片，靠底色和留白分层；写入确认卡的细边是例外，用来提醒。

## 验证

- 测试不连真实数据库，用 `service/test/fixtures/fake-dbx-mcp.mjs`。
- 改动 `service/src` 后运行 `npm run build:service`，提交新的 `dbx-service.cjs` 和 `plugin.json` 摘要。
- 同一批未发布改动只提升一次版本；`service/src/contract.ts` 的 `SERVICE_VERSION` 与插件版本一致。

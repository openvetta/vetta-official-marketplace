# DBX 数据库

让 Vetta 的 Agent 查询和修改你在 [DBX](https://github.com/t8y2/dbx) 里配置的数据库，并把结果渲染成会话里可以操作的卡片。插件 id 仍是 `dbx-observatory`，已安装的用户可以直接更新。

## 工作方式

```text
Agent 工具（界面进程）-> 本地服务（service/dbx-service.cjs）-> dbx-mcp（stdio）-> 数据库
        |                                                      使用 DBX 自己的连接和权限
        +-> 会话里的卡片
```

| 工具 | 对应的 dbx-mcp 工具 | 卡片 |
| --- | --- | --- |
| `dbx_connections` | `dbx_list_connections` | 无 |
| `dbx_schema` | `dbx_list_tables`、`dbx_get_schema_context`、`dbx_search_schema`、`dbx_list_databases` | 表结构浏览 |
| `dbx_query` | `dbx_query`（自身会拒绝写入） | 表格、图表、执行计划、SQL |
| `dbx_execute` | `dbx_execute_query` | 先确认，再逐条显示结果 |

## 写入

- `ApprovalGate` 会拦住 `dbx_execute`，直到用户点「执行」。用户可以先改 SQL，Agent 会知道实际执行的是什么。
- `autoRunConnectionIds` 里的连接，普通写入不再询问。`assessSql` 会识别改表、授权、缺少 `WHERE` 以及看不懂的语句，这些始终询问。
- DBX 自己的 MCP 权限仍然有效。插件不设置 `DBX_MCP_ALLOW_WRITES`，否则会盖掉用户在 DBX 里的选择。
- 写入后没有收到结果时，报告为 `write_outcome_unknown`，不会自动重试。

## 数据

- 服务不把结果和 SQL 写入磁盘，只保存 `settings.json`（`dbxMcpPath`、`autoRunConnectionIds`）。
- 随会话保存的工具结果最多包含 50 行预览。完整结果（最多 1000 行）只在内存里，重启 Vetta 后卡片会提示重新查询。
- 首次启动 0.2.0 时会删除 0.1.0 采集的历史指标。

## 开发

```bash
npm install --ignore-scripts
npm run check && npx vitest run
npm --prefix service ci --ignore-scripts
npm run check:service && npm run test:service
npm run build:service   # 改动 service/src 后运行，同时更新 plugin.json 里的摘要
npm run build && npm run validate
```

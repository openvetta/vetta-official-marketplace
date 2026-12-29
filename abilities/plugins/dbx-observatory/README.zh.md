# DBX 数据库观测台

在 Vetta 桌面端里只读观测 MySQL、MariaDB 和 PostgreSQL，复用你在 [DBX](https://github.com/t8y2/dbx)
里已经配置好的连接。

插件本身不直连数据库，也不保存任何凭据。它请本机的 `dbx-mcp`（随 DBX 提供）在你打开观测的连接上
执行一组固定的只读语句，把结果留在这台电脑上，再用一个工作区页面和 5 个只读 Agent 工具展示出来。

## 使用前提

- 同一台机器上装好 DBX，并开启它的 MCP、允许列出连接。
- DBX 里有一个 MySQL、MariaDB 或 PostgreSQL 连接。
- Vetta 正在运行。Vetta 完全退出后不再采集，下次打开会接着记。

## 结构

- **界面（`src/`）**：一个工作区视图（`observatory`），分概况、详情、提醒、设置四个标签页。
  页面可见时每 30 秒读一次本地服务，自己不查数据库。
- **服务（`service/`，打包成 `service/dbx-service.cjs`）**：`plugin.json` 里声明的 `host-node`
  进程。调度、历史文件、提醒规则和 `dbx-mcp` 的 stdio JSON-RPC 客户端都在这里。每一轮采集都跑
  `service/src/metrics/` 里那组固定的只读语句；`service/src/metrics/privacy.ts` 负责把查询
  归一化、去掉字面量之后才写盘。
- **Agent 工具（`src/tools/`）**：`overview`、`series`、`slow_queries`、`capacity`、`blocking`。
  每个只调用本地服务的读接口，都不会调用 `sampleNow`、`updateSettings` 或 `connections(refresh)`。
- **技能（`agent/skills/dbx-observatory/SKILL.md`）**：告诉 Agent 什么问题该用哪个工具，以及
  数据过期、缺失、无法判断时该怎么说明。

```text
plugin.json                 身份、权限、随包服务及其 SHA-256
ability.json                市场卡片信息（图标、详情页）
presentation/detail.json / presentation/detail.zh.json 英文 / 中文详情页
src/
  index.tsx                 装配：服务客户端、提醒、工作区视图、Agent 工具
  domain/                   渲染进程侧的服务客户端与协议类型
  features/workbench/       工作区界面（components、hooks、services）
  tools/                    Agent 工具注册及其判定辅助
  shared/                   格式化、i18n 辅助、少量共享组件
  test/                     插件全部测试
agent/skills/               随插件发布的技能
service/
  src/                      host-node 服务源码（采集、调度、历史、提醒、HTTP）
  test/                     服务测试和假的 dbx-mcp 夹具
  dbx-service.cjs           构建产物，跟随源码提交，市场包按它固定校验值
locales/                    运行期 i18n 文案（en、zh）
```

## 数据与隐私

- 数据库凭据留在 DBX 里。插件只拿到连接 id 和自己那几条只读语句的结果。
- 不保存 SQL 原文：模板先归一化、截断到 300 字符再写盘（`service/src/metrics/privacy.ts`）。
- 错误信息经过 `sanitizeErrorMessage` 清理，连接串、密码、Bearer token 不会进入界面、Agent
  结果或历史文件。
- 历史保存在服务的私有数据目录（`VETTA_SERVICE_DATA_DIR`），每个连接每天一个 JSONL 文件，
  按保留天数（默认 7 天）清理。
- 插件不读 `~/.vetta`、不读 DBX 自己的数据目录，也不碰用户的任何凭据。

## DBX MCP 调用开销

每一轮采集都会调用 `dbx-mcp`（`dbx_query`，偶尔 `dbx_list_connections`）。这些调用会占用 DBX
的 MCP 调用历史，且无法关闭。按默认 5 分钟一轮算，一个开启的连接每天大约 432 条（MySQL）到
456 条（PostgreSQL）；设置页会显示实时估算。慢查询每 15 分钟、容量每小时、复制探测每小时各一次。
如果 DBX 的 MCP 历史保留条数偏小，在 DBX 的「设置 → 数据」里调高。

## 支持的数据库

| 引擎 | 状态 |
| --- | --- |
| MySQL 8.0 | 已实测 |
| PostgreSQL 16 | 已实测 |
| MySQL 5.7 | 按同样的文档查询适配，未对真实服务器实测 |
| MariaDB | 按同样的文档查询适配，未对真实服务器实测 |
| 其他 PostgreSQL 版本 | 按同样的文档查询适配，未对真实服务器实测 |
| 金仓、Redis、MongoDB、SQLite | 不支持（显示为不支持，不会采集） |

PostgreSQL 的最耗时查询需要 `pg_stat_statements` 扩展已安装、已预加载且账号可读。没有它时其他
指标照常采集，工作区会把这项受限说明清楚，而不是藏起来。

## 开发

```bash
cd abilities/plugins/dbx-observatory
npm install --ignore-scripts
npm run check          # 插件的 tsc --noEmit
npm run check:service  # 服务的 tsc
npm test               # 先跑插件 vitest，再跑服务测试
npm run build          # vite 构建（同时把固定版本的服务包复制到 dist/assets）
npm run validate       # vetta-plugin validate
```

服务单独构建并按摘要固定：

```bash
npm run build:service                 # 打包 service/src，写出 service/dbx-service.cjs，并把 SHA-256 写回 plugin.json
node scripts/build-service.mjs --check # 提交的服务包或 plugin.json 里的摘要过期时报错
```

`dist/`、`release/`、`node_modules/` 不提交；市场 CI 从源码构建安装包并核对服务包摘要。

## 版本规则

插件版本写在 `plugin.json`、`package.json`、`package-lock.json` 和 `ability.json` 里，必须与市场
条目一致。同一批未发布的分发内容变更只提升一次版本，不按提交递增；已发布的版本不可覆盖。详见仓库
根目录的 `AGENTS.md`。

## 排错

- **提示「没有找到 dbx-mcp」**：安装 DBX、在它里面开启 MCP，或在插件「设置 → 高级」里填
  dbx-mcp 路径。
- **提示「DBX 没有允许访问」**：DBX 的 MCP 权限拒绝了请求，在 DBX 里允许 Vetta 访问连接。
- **PostgreSQL 没有慢查询**：`pg_stat_statements` 缺失或没有预加载，工作区会分别说明是哪种。
- **数值显示「—」**：这一轮没读到该指标，插件不会用 0 冒充。
- **趋势线断开**：Vetta 关过或某一轮失败，断开是真实的采集间隔。

## 命名说明

DBX 的名称和图标（assets/icon.png）用来说明这个插件读的是哪个客户端的数据。这是一个独立的 Vetta
插件，不是 DBX 官方出品，也不代表 DBX 认可。

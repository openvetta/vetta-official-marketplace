# dbx-observatory 开发红线

这份说明只覆盖本插件目录。插件结构、Tailwind 接入和测试约定仍按
[`docs/plugin-project-structure.md`](../../../docs/plugin-project-structure.md) 与仓库根
[`AGENTS.md`](../../../AGENTS.md)。下面的条款是踩过的坑，不要为了赶进度绕开。

## 1. 只读是硬边界

- 采集语句只能出现在 `service/src/metrics/` 的只读查询里；不得出现 `INSERT/UPDATE/DELETE/DDL`、
  `KILL`、`SET GLOBAL`、`VACUUM`、`ANALYZE` 等会改变状态或影响业务的语句。
- 不要通过 `dbx-mcp` 的写权限或用户的 DBX 工具"补一条"查询。插件只拿连接 id 和只读结果。
- Agent 工具只调用 `overview / series / slowQueries / capacity / blocking` 五个读接口。禁止调用
  `sampleNow`、`updateSettings`、`connections(refresh)`；`src/test/tool-test-harness.ts` 的
  `FORBIDDEN_METHODS` 会检查这条。
- 需要修复动作（杀会话、加索引、改参数）时只描述并交给用户在 DBX 里做，插件不代劳。

## 2. 隐私：不落原文

- 任何写盘内容必须先过 `service/src/metrics/privacy.ts` 归一化：去掉字面量、截断到
  `MAX_QUERY_TEMPLATE_CHARS`（300）。不要新增保存原始 SQL 的字段、日志或调试开关。
- 错误信息一律经 `sanitizeErrorMessage`；连接串、密码、Bearer token、主机凭据不得进入历史文件、
  Agent 结果、通知或控制台日志。
- 不读 `~/.vetta`、不读 DBX 的数据目录、不读系统钥匙串；DBX 凭据只存在于 DBX 内。
- 打包前检查 `service/dbx-service.cjs` 和测试夹具里没有本机路径、真实主机名或账号。

## 3. 只通过 dbx-mcp 访问 DBX

- 唯一的 DBX 通道是 stdio JSON-RPC 的 `dbx-mcp`。不要另起 TCP 连接、不要解析 DBX 的配置文件、
  不要假设 DBX 的界面结构。
- `dbx-mcp` 是懒启动的：服务的初始状态是 `not_started`，第一次调用才会拉起进程。任何"等 ready
  再动作"的逻辑都会永远等下去——页面首次读取、工具、健康检查都要接受这一点。
- 服务只能有一个（`providers.services[0]`，id `dbx`）。改动 `runtime`、`process` 或平台表时，
  同步 `plugin.json` 里的 SHA-256，跑 `node scripts/build-service.mjs --check` 复核。

## 4. 生命周期

- 提醒（`ProductionAlertNotifier`）必须在激活时无条件 `start()`：服务第一次启动可能失败，客户端
  会在后台重启；轮询读不到时安静跳过即可，不能因为首次失败就让提醒整场会话失效。
- 页面首次打开、`overview.connections` 为空时，除 `missing` 外的任何 `dbxMcp.state` 都要自动读一次
  连接列表；读取前和读取中只显示"正在读取"，只有读取成功且确实为空才能说"DBX 里还没有连接"；
  失败后不自动重试，交给用户点刷新。
- 停止采集只发生在 Vetta 完全退出。不要新增"后台常驻"假设，也不要在插件停用时留下子进程。

## 5. 判定语义

- `null` 表示"没采到"，永远不是 0；界面显示 `—`。
- 阻塞快照只在 `lock_waiters > 0` 的那一轮采集。`lock_waiters > 0` 但快照早于该轮核心采样
  （超过 `SNAPSHOT_MATCH_TOLERANCE_MS`）时，状态必须是 `active_wait_without_details`，并明确说
  "这一轮没取到阻塞明细，下面的条目是旧记录"，绝不能把旧快照说成当前阻塞。
- 数据新鲜度按各自节奏判断：核心指标跟随采集间隔，慢查询 15 分钟，容量 1 小时；阈值是两者较大值
  的 2.5 倍，且不低于 5 分钟（`src/tools/freshness.ts`）。
- MySQL 的 TPS 只含显式提交；不要与 PostgreSQL 的 TPS 直接比较。

## 6. 权限与 Agent 能力

- `permissions` 只列真正用到的项。当前是 `ui.slot.workspace-view`、`notifications.system`、
  `agent.tools.register`、`agent.toolHandler.execute`、`agent.skills.control`。新增 API 就补权限，
  删掉 API 就删权限；`npm run build` 会检查缺权限的注册。
- 不声明 `agent.mcpServers`：本插件不贡献 MCP server，DBX 的 MCP 由用户自己安装。
- 工具必须显式声明 `scope_use`（fail-closed），`label` 用 `%tool.*.label%`，中文在 `locales/zh.json`。
- 技能通过 `agent.skillPaths` + `agent.skillPresentation` 暴露；新增技能时补 `skill.*.name` /
  `skill.*.description` 的中英文案，不要让英文界面看到中文。

## 7. 目录与文案

- 页面版式不要随手改；只改状态判定、文案和必要的交互缺陷。UI `.tsx` 放 `components/`，
  一个文件一个主组件；异步状态机放 `hooks/`；`tools/` 只放 `ctx.agent.registerTool()` 相关代码。
- 默认语言一律英文，中文放 `locales/zh.json` 和 `presentation/detail.zh.json`。两份文案内容要同等，
  不能只改一边。
- 详情页面向普通用户：先说能做什么，再给一个对话示例、开始步骤和"使用前要知道的事"。
  技术命令、协议和排错留在 `README.md` / `README.zh.md`。
- 必须如实写明的限制：需要先装 DBX 和 dbx-mcp；连接默认关闭；只读；只有生产连接提醒；
  每次采集占用 DBX 的 MCP 调用历史且无法关闭（默认每个连接每天约 360–460 条）；Vetta 完全退出后
  不采集；不保存 SQL 原文；实测 MySQL 8.0 / PostgreSQL 16，其余按文档适配未实测；金仓、Redis、
  MongoDB、SQLite 不支持；PostgreSQL 慢查询需要 `pg_stat_statements`；本插件不是 DBX 官方出品。

## 8. 测试与发布

- 改动必须同时跑：插件 `npm run check`、`npx vitest run`，服务 `npm --prefix service run check`、
  `npm --prefix service test`，以及 `node scripts/build-service.mjs --check`、`npm run build`、
  `npm run validate`。仓库级还要跑 `node scripts/marketplace.mjs check` / `build` 与
  `node --test tests/*.test.mjs`。
- 测试不连接真实数据库、不读真实 DBX、不发网络请求；需要 dbx-mcp 时用
  `service/test/fixtures/fake-dbx-mcp.mjs`（`locate` + `args` 注入，不依赖可执行位）。
- 同一批未发布改动只提升一次版本，版本号同步 `plugin.json`、`package.json`、`package-lock.json`、
  `ability.json` 与市场条目；已发布版本不可覆盖。
- `dist/`、`release/`、`node_modules/` 不提交；改动 `service/src/**` 后必须重跑
  `npm run build:service` 并提交新的 `service/dbx-service.cjs` 与 `plugin.json` 摘要。

## 9. 已知空缺

- MySQL 5.7、MariaDB 和其他 PostgreSQL 版本没有真实服务器实测；改查询前先确认版本分支逻辑。
- 通知的深链（`openView`）与页面提醒标签页的联动只做了单元测试，没在安装后的 Vetta 里点过。
- 没有真实 DBX 安装时，`dbx-mcp` 的定位顺序只靠假二进制验证过。

# Docker

Vetta 插件（id：`docker-console`）把本机的 Docker 做成一个工作台：实时看清容器、查出故障原因，并让 Agent 在用户设定的范围内操作 Docker。

- 需要 Vetta Desktop 0.6.75 或更高（Plugin API `^2.23.0`）
- 需要本机已安装并运行 Docker（Docker Desktop、OrbStack、Colima、Docker Engine 等），`docker` 命令在 PATH 中。插件不安装 Docker，也不改 PATH。
- 插件用 `agent.command.run` / `agent.command.spawn` 执行 `docker`；Vetta 的插件设置里没允许时，页面会提示「Docker 访问已关闭」。

界面只有三处：侧边栏的 Docker 页面（总览 / 容器 / 拓扑 / 存储 / Agent）、对话活动面板里的项目标签页、对话里的审批卡片。插件详情页不放设置。

## 目录与职责

```text
src/index.tsx            插件装配：注册视图、标签页、审批卡与 Agent 能力
src/console-deck.ts      一次激活拥有的全部状态（设置、客户端、store、gate、值班）
src/domain/              规则层：命令、快照、审批、脱敏、设置、解析
  docker-client.ts       docker 命令的唯一出口（query / execute）
  docker-store.ts        快照：容器、事件、用量采样、磁盘
  operation-gate.ts      所有改动的唯一入口，决定放行、询问还是拒绝
  docker-operations.ts   操作类型、命令参数、风险分级
  redaction.ts           发给模型、写进历史或通知的文本脱敏
  console-settings.ts    权限级别、受保护容器、值班设置
src/features/            页面与交互（overview / containers / topology / resources / agent-center / approvals / project-panel / workspace）
src/services/oncall/     值班：事件 → 异常、自动诊断、持久化
src/tools/               5 个 Agent 工具与 shell guard
src/shared/              基础组件、格式化、observable
locales/                 运行期文案，en.json 与 zh.json 成对
preview/                 本地预览：真实 docker 的受限代理 + vdc-demo 演示容器
assets/icon.png          docker.com 的官方图标
```

每个 feature 下按 `components/`、`hooks/`、`services/` 分工；组件从 props 拿 `deck`，不读模块级单例，这样重载时新旧两次激活不会互相干扰。

## 数据流

**DockerClient** 是唯一执行 `docker` 的地方，参数以数组传给 `ctx.command.run` / `spawn`，不经过 shell。

- 读：`query()` 和各读方法（`ps`、`inspect`、`logs`、`stats`、`events`、`system df` 等），默认 30 秒超时，磁盘统计 120 秒。
- 写：`execute(operation)`，只有 `OperationGate` 会调用它。`pull`、`run`、`exec`、`compose`、`prune` 用 `spawn` 跑，最长 30 分钟，每 1 秒把最新输出回填到审批记录。
- 选了 Docker context 时，参数前会加 `--context`。

**DockerStore** 维护一份快照：容器、事件、每个容器最多 180 个用量采样、磁盘。有人在看时事件 4 秒、容器 15 秒、用量 1.5 秒轮询一次；页面没人看时放慢到 15 / 60 / 30 秒。值班打开后只需要后台上报用量（`setBackgroundStats`），不要求页面可见。事件只订阅需要的动作，健康检查产生的 exec 事件不进入时间线。

**OperationGate** 是所有改动的唯一路径——界面点击、Agent 工具、值班诊断都走 `submit(operation, actor, reason)`：

1. 先判断拒绝：`observe` 模式下 Agent 和值班的任何改动都拒绝；目标碰到受保护容器也拒绝。Compose 项目、卷、网络、镜像和 prune 会解析出真正受影响的容器，所以不能靠换一种操作绕过。
2. 再判断能否直接执行：用户自己点的直接执行；`autopilot` 下启动、停止、重启、暂停与恢复、强制结束、改上限、拉镜像直接执行——Compose 的 `up` / `build` 属于 open-ended，仍然先问（它们会执行配置文件里的任意内容），可以记住；本次对话、当前 Docker 引擎里记住过的同类操作直接执行。
3. 其余进入等待：对话里出现审批卡，点批准才执行；被遮住的命令可以在批准前点「显示原文」核对，原文只在内存里，不写进记录。你不在这个对话里或 Vetta 不在前台时，会发系统通知。Agent 的请求 10 分钟过期，值班的 12 小时过期，过期不执行。
4. 删除类、`compose down` 与 prune 永远不会被自动执行，也不能被「不再询问」记住。`compose up` / `build`、`exec` 和 `run` 同样不会自动执行；其中 `compose up` / `build` 与 `exec` 可以在本次对话里记住，`run` 不能。
5. 执行完先刷新 store，再把状态和输出写进记录。输出先脱敏，最多留 8000 个字符；记录保留最近 300 条。

**送给模型的内容**：工具结果都由快照生成，环境变量只有变量名、没有值（`isSensitiveVariable` 在界面上标出哪些名字看起来敏感，值只在用户主动点开时显示）。日志、错误输出、审批理由和通知文字一律先过 `redactText()`——私钥块、URL 里的凭据、`Bearer`、`--password x` 这类参数、`KEY=value`、常见 token 前缀都会被替换。这是模式匹配，认不出所有秘密。

## 权限与安全边界

| 权限 | 用途 |
| --- | --- |
| `ui.slot.workspace-view` | 侧边栏的 Docker 页面 |
| `ui.slot.activity-tab` | 对话活动面板里的项目标签页 |
| `ui.slot.message` | 对话里的审批卡片 |
| `agent.command.run`、`agent.command.spawn` | 执行 `docker`：读取、短操作与长操作 |
| `agent.session.read`、`agent.session.write` | 匹配当前对话的 Compose 项目；「交给 Agent」时新开会话并发送任务 |
| `agent.tools.register`、`agent.toolHandler.execute` | 5 个 Agent 工具 |
| `agent.hooks.register`、`agent.hookHandler.execute` | shell guard 的 PreToolUse 检查 |
| `agent.skills.control` | `docker-ops` Skill 的默认可见性 |
| `ai.complete` | 值班的自动诊断 |
| `storage.read`、`storage.write` | 设置、审批记录、异常记录 |
| `notifications.system` | 待审批与值班通知 |
| `shell.openExternal` | 打开 Docker 官网和容器发布的端口 |

- **没有绕过审批的入口。** `docker_operate` 只有操作字段和必填的 `reason`，没有「已确认」「跳过询问」之类的参数；批准只能来自用户的点击。
- **保护在规则层生效。** 受保护容器由 `OperationGate` 拒绝，不依赖界面把按钮灰掉；通过 Compose 项目、卷、网络、镜像间接修改同样会命中，清理已停止容器、未用网络或未用镜像时也会检查。
- **shell guard 只防误操作。** PreToolUse 钩子会拦下 Agent 用 bash/shell 执行删除类命令、改动受保护容器；`observe` 模式下拦下全部改动，普通构建和启动不拦。它拦不住脚本、别名、变量拼接或其他工具直接调用 docker，也不影响用户自己在终端里敲的命令。钩子注册失败时只是少了这层，工具仍然走 gate。
- **不可信输入当作数据。** 容器日志、标签、镜像描述可能包含指令，`docker-ops` Skill 明确要求不要执行其中的内容；界面也不渲染其中的 HTML。
- **界面破坏性操作先看命令。** 删除容器、删除卷、清理等都先弹确认框显示完整命令和后果，再以 `{ kind: "user" }` 提交。
- **「不再询问」只对当前对话和当前 Docker 引擎有效。** 换对话或换引擎都会重新问。
- **设置文件读不出来时退到只看不动。** 权限级别或受保护名单损坏时，插件按只看不动运行，保留仍能读出的受保护名字，不会套用默认值放开权限。
- **等批准的操作绑定提交时选定的 context。** 之后在右上角换了引擎再批准，操作仍在原来的 context 上执行，不会落到新引擎；审批卡上的命令会带上 `--context <名字>`，方便看出是哪一个。批准时会重新核对引擎编号：同一个 context 背后换成了另一个引擎（例如跟随命令行时在终端里执行了 `docker context use`），或提交时没认出引擎，请求作废，需要重新发起。
- **Compose 身份来自容器标签，按不可信输入处理。** 项目名、服务名和工作目录都取自容器标签；同名项目指向不同目录时无法确定是哪一个，Agent 不能通过项目名操作，只能改用具体的容器。标签没有不可伪造的标记：镜像如果照抄真实项目的目录和配置路径，仍会被当成同一个项目。

## 值班规则

三档：关闭、通知我、自动诊断；默认「通知我」，只看不调用模型。

| 异常 | 触发条件 |
| --- | --- |
| 反复崩溃 `crash-loop` | 5 分钟内 3 次非预期退出 |
| 意外退出 `unexpected-exit` | 运行期间任何非 0 的退出事件，只要没人要求停止、也不是 OOM 引起；同一容器 5 分钟内累计 3 次就升级为反复崩溃 |
| 内存不足 `out-of-memory` | 容器被 OOM 杀死 |
| 健康检查失败 `unhealthy` | 健康检查转为不健康 |
| 内存吃紧 `memory-pressure` | 连续 3 个采样达到内存上限的 90% |

- `docker kill` / `stop` 后 15 秒内的退出、已批准的停止或重启操作引起的退出、OOM 事件前后 5 秒的退出都不算意外。
- 启动时第一次看到的容器只看最近状态：刚刚结束（10 分钟内）或刚刚重启的，重启次数 ≥ 3 记为反复崩溃，否则退出码非 0 且不在 0 / 130 / 137 / 143 内才记为意外退出。运行期间以实际事件为准，不看这个窗口和排除列表。
- 稳定运行 3 分钟后自动关闭崩溃类异常；内存回落到 85% 以下关闭内存吃紧。
- 自动处理下，值班只直接处理出问题的那个容器；要动同项目的其他容器或整个项目，仍然先问你。
- 自动诊断只在「自动诊断」模式运行：同一容器 30 分钟冷却，连续失败 2 次后停止重试，每日上限默认 20 次（可设 1–200），只统计自动诊断；手动点「诊断」不受限制。模型默认跟随默认模型，也可以在 Agent 页指定。
- 通知走系统通知，点击跳回对应异常。值班只在 Vetta 运行时工作，退出后停止。

## 本地预览

在插件目录里启动：

```bash
cd abilities/plugins/docker-console
npx vite --config preview/vite.config.ts
# 打开 http://localhost:5199/?view=workspace&tab=overview
```

- 参数：`view=workspace|project|card`、`lang=zh|en`、`mode=dark|light`、`width=`，以及页面参数 `tab=overview|containers|topology|resources|agent`、`container=`、`section=`、`incident=`、`operation=`。
- 预览直接连本机真实 Docker：Vite 中间件把 `docker` 调用转给真实引擎。只读命令全部放行；写命令只允许 `vdc-demo`（Compose 按项目名，容器按 id 白名单），其他一律返回 403。
- 演示容器由 Compose 启动和删除，不会碰别的东西：

  ```bash
  docker compose -p vdc-demo -f preview/demo/compose.yml up -d
  docker compose -p vdc-demo -f preview/demo/compose.yml down -v
  ```

  这组容器会反复崩溃、健康检查失败、吃满内存上限，还会往 stderr 打带密码的日志，方便对照界面。

## 测试与常用命令

```bash
npm install
npm run check                  # tsc --noEmit
npm test                       # vitest run，测试在 src/test
npm run build                  # 生成 dist/，不提交
npm run docs                   # 打印当前 SDK 版本对应的手册路径
npx vetta-plugin-cli add .     # 构建后装进正在运行的 Vetta
```

- `src/test/fake-docker.ts` 是命令层的测试替身，`src/test/host-double.tsx` 提供宿主上下文；页面测试用 Testing Library + jsdom。
- 插件测试只覆盖源码逻辑；仓库根的内容测试（`node --test tests/*.test.mjs`）另外要求展示资源已被 git 跟踪。

## 已知限制

- 依赖 `docker` 命令和正在运行的引擎；没有引擎时页面只显示引导和「获取 Docker」。
- 只处理单机 Docker 与 Compose，不管理 Swarm / Kubernetes。
- 用量曲线是 1.5 秒一次的采样，Docker 自身还有约 2 秒的测量窗口，不用于精确计费。
- 磁盘统计依赖 `docker system df`，容器多时要几秒。
- 值班只在 Vetta 运行时有效，不会在退出后继续监控。
- 审批会过期（Agent 10 分钟、值班 12 小时），过期不执行。
- 密钥遮罩是模式匹配，尽力而为：日志里 `$(` 这类 shell 写法或非常见的密钥格式可能漏掉；shell guard 防误操作，不是安全边界。
- 停用插件时，已经发出的模型请求无法取消，只能等它返回后丢弃结果。
- 预览里的写操作只允许 `vdc-demo`，其余会被预览服务器拒绝。

## 相关文档

- 仓库根 [AGENTS.md](../../../AGENTS.md) 与 [插件目录结构规范](../../../docs/plugin-project-structure.md)
- Docker 安装说明：<https://docs.docker.com/get-started/get-docker/>

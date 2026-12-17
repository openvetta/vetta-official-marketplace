# PPT 工具箱

Vetta 桌面插件工程。**先读手册再写代码**——不要凭记忆写 SDK API，这套合同变化很快。

## 第一步：装依赖，然后找到手册

```bash
npm install
npx vetta-plugin-cli docs
```

`npm install` 必须先跑：`vetta-plugin-cli` 是 `@vetta-org/plugin-cli` 的命令名，装完才在
`node_modules/.bin` 里。还没装就想跑，用全名 `npx @vetta-org/plugin-cli docs`。

**手册会过期。** 它是随 SDK 装进 `node_modules` 的快照，工程不升级就永远停在初始化那天的
版本——本文件同样是那天的快照。开工前先确认一次：

```bash
npx vetta-plugin-cli docs --check-latest
```

落后就按它打印的命令升级 SDK 再重读手册。**两者冲突时以 `docs` 输出的手册为准。**

## 目录职责

详见 `docs/plugin-project-structure.md`（市场仓库根目录）：

- `src/index.tsx` 只做装配与清理；业务与 JSX 放到 `domain/`、`tools/`、`features/`。
- `tools/` 只放 `ctx.agent.registerTool()` 的工具；`register-tools.ts` 负责统一注册并返回清理句柄。
- `features/ppt-toolbox/components/` 放所有 UI `.tsx`（一个文件一个主组件）；异步状态机放 `hooks/`。
- `domain/` 放纯逻辑：大纲校验、生成、读取、路径规则；`shared/` 只放跨两处复用的格式化与事件。

## 开发闭环

```bash
npm run dev            # Vite + Module Federation 开发服务器
npm run build          # 产出 dist/
npm run install:vetta  # 打包并装进正在运行的 Vetta（需要 Vetta 已启动）
npx vetta-plugin-cli watch   # 热更新：宿主改从本工程目录加载
npx vetta-plugin-cli uninstall  # 卸载
```

开发期建议开热更新（`watch`）：改完即生效，不用每次重新打包安装。改 `plugin.json`
的权限或命令声明时仍需重新安装一次，让宿主把授权落盘。`watch --stop` 关闭。

## 能力市场发布

本仓库采用静态分发模式。修改插件版本时同步仓库根 `.vetta/marketplace.source.json` 与包内身份文件
（`plugin.json`、`ability.json`、`package.json`、`package-lock.json`），回仓库根运行
`node scripts/marketplace.mjs check`。源码 PR 审核合入 `main` 后，CI 构建新版本并生成 `gh-pages` 索引。
不要手工维护 `marketplaceVersion` 或 `releases`，也不要提交 `dist/`、`release/`。

## 不可违反的几条

- **样式只用 Tailwind `className`**。禁止在 `style.css` 里写业务选择器；插件与宿主共享页面。
- **可能失败的路径必须上报**：读文件、解析、外部库的 catch 里调用 `ctx.ui.notify({ message, error })`，
  不丢弃原始 error。
- **权限按需最小声明**；缺权限在运行时只是静默跳过，所以改动前对着手册核对。
- **不要写 `agent_mode`**（已废弃，无运行时语义）。何时不该用某工具写进工具 description 的反向段。
- **顶层不要出现依赖共享 React 的 JSX**，放进组件或 `activate` 内（Module Federation 加载时序）。
- 依赖用 registry 上已发布的 semver，不要 `workspace:*`。

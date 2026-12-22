# PPT工具箱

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

本插件是 Skill 型插件：创建/编辑/动画/渲染逻辑全部在 `agent/skills/ppt-authoring/` 的 Python
脚本与 `references/` 文档里；`src/index.tsx` 只保留空的 `definePlugin` 激活入口（清单要求模块化插件
必须有入口），不注册 UI、工具或工作区视图。

- `agent/skills/ppt-authoring/scripts/`：`ppt_lib.py`（python-pptx 辅助库）、`ppt_run.py`、
  `ppt_reader.py`、`ppt_unpack.py`、`ppt_pack.py`、`ppt_validate.py`、`ppt_render.py`、
  `ppt_animations.py`、`ppt_doctor.py` 与共用模块 `_ppt_common.py`。
- `agent/skills/ppt-authoring/references/`：创建、编辑、动画、校验渲染、排错速查文档。
- 修改 Python 脚本后不要提交 `__pycache__`（`.gitignore` 已忽略），脚本入口已设置 `sys.dont_write_bytecode = True`。
- 开发约定详见 `docs/plugin-project-structure.md`（市场仓库根目录）。

## 开发闭环

```bash
npm run dev            # Vite + Module Federation 开发服务器
npm run build          # 产出 dist/（Module Federation 入口）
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

- **可能失败的路径必须上报**：Python 脚本用 `PptError` + `print_error` 输出可读错误；不要静默吞掉异常。
- **权限按需最小声明**；本插件只需要 `agent.skills.control`。
- **不要写 `agent_mode`**（已废弃，无运行时语义）。
- 依赖用 registry 上已发布的 semver，不要 `workspace:*`。

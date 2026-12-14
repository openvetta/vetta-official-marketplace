# Billion Context

Vetta 桌面插件工程。**先读手册再写代码**，不要凭记忆写 SDK API。

```bash
npm install
npx vetta-plugin-cli docs            # 手册绝对路径与对应 SDK 版本
npx vetta-plugin-cli docs --check-latest
```

仓库根的 `AGENTS.md` 与 `docs/plugin-project-structure.md` 是上位约束；本文件只补这个插件特有的几条。

## 这个插件是什么

用插件托管的本地服务运行开源压缩代理 [billion-context](https://github.com/ranxianglei/billion-context)。
插件列出用户在 Vetta 里已配置的服务商，每个一个开关；开着的服务商，请求经代理转发（`<服务地址>/bili/<baseUrl>`）。
不新增 Provider、不往模型选择器加条目、不让用户填地址或密钥。纯代理模式：不注册 Agent 工具，不发 `x-bili-plugin` 头。

界面两处：工作区视图（侧边栏入口，服务、服务商开关、运行情况）与能力详情槽（一行状态 + 打开视图的按钮）。

## 开发闭环

```bash
npm run check           # tsc --noEmit
npm test                # vitest
npm run build           # vite build，产出 dist/
npm run build:service   # 重建 service/billion-context-service.zip 并把 SHA-256 写进 plugin.json
node scripts/build-service.mjs --check   # 只核对已提交的压缩包与锁文件一致
```

## 不可违反的几条

- **服务压缩包是固定字节。** 升级 billion-context 时只改 `service/package.json` 与锁文件，再运行
  `npm run build:service`；不得手改 `plugin.json` 里的 SHA-256，也不得在运行时下载任何组件。
  压缩包用 `npm ci --ignore-scripts --omit=optional` 构建，排序、时间戳与权限固定。
- **代理不得自更新或联网取资源。** 关闭项同时写在 `plugin.json` 的服务环境变量和 `src/domain/proxy-config.ts`
  生成的配置里；升级 billion-context 后重新核对（见 README「运行时关闭项」）。
- **网关 API 只在 `src/gateway-contract.ts` 声明。** `listGatewayProviders` / `setProviderGateway`（权限
  `models.gateway`）尚未进已发布的 SDK 类型，别处不要用 `any` 绕过。开关状态由 Vetta 持久化，插件不另存一份；
  `setProviderGateway` 返回 `false` 表示用户拒绝了确认或已关闭，不是错误。
- **代理配置覆盖所有列出的服务商**（不只开着的），按去掉末尾 `/` 的 baseUrl 建键；配置变化用
  `POST /__bili/config/reload` 热加载（`createProxyConfigSync`），不要为改配置重启服务。
- 插件代码拿不到也不要碰 API Key；插件存储里只有「用户按过停止」这一个标记（`settings.json`）。
- 样式只用 Tailwind `className`；可能失败的路径必须 `ctx.ui.notify({ message, error })` 上报。
- 用户可见文案同时写 `locales/en.json` 与 `locales/zh.json`。
- **署名是 billion-context 许可证的条件**：工作区视图、README、市场详情必须保留指向
  https://github.com/ranxianglei/billion-context 的声明，`LICENSE` 保留其全文。

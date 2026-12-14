# Billion Context

Vetta 桌面插件工程。**先读手册再写代码**，不要凭记忆写 SDK API。

```bash
npm install
npx vetta-plugin-cli docs            # 手册绝对路径与对应 SDK 版本
npx vetta-plugin-cli docs --check-latest
```

仓库根的 `AGENTS.md` 与 `docs/plugin-project-structure.md` 是上位约束；本文件只补这个插件特有的几条。

## 这个插件是什么

用插件托管的本地服务运行开源压缩代理 [billion-context](https://github.com/ranxianglei/billion-context)，
并为用户添加的每个上游发布一个走代理的模型 Provider（`<服务地址>/bili/<上游地址>`）。
纯代理模式：不注册 Agent 工具，不发 `x-bili-plugin` 头。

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
  生成的配置里；新增上游版本后重新核对（见 README「运行时关闭项」）。
- **`contextManagement: "external"` 只在 `src/provider-contract.ts` 扩展类型。** 发布的每个 Provider 都带它，
  不要在别处用 `any` 绕过。
- **`replaceOwnedProviders` 按省略删除且返回掩码密钥**，所以每次都用 `src/provider-sync.ts` 重建完整真相，
  用真实密钥写入；不要逐个增删。
- API Key 只放 `ctx.secrets`，其余放插件存储；不要把密钥写进代理配置文件或日志。
- 样式只用 Tailwind `className`；可能失败的路径必须 `ctx.ui.notify({ message, error })` 上报。
- 用户可见文案同时写 `locales/en.json` 与 `locales/zh.json`。
- **署名是 billion-context 许可证的条件**：设置页、README、市场详情必须保留指向
  https://github.com/ranxianglei/billion-context 的声明，`LICENSE` 保留其全文。

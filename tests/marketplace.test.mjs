import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const catalog = readJson(resolve(root, ".vetta/marketplace.source.json"));
const bySlug = new Map(catalog.abilities.map((ability) => [ability.slug, ability]));
const trackedFiles = new Set(execFileSync("git", ["ls-files", "-z"], { cwd: root }).toString("utf8").split("\0"));

function assertTrackedPresentationResource(path) {
  const repositoryPath = relative(root, path).split(sep).join("/");
  assert.ok(trackedFiles.has(repositoryPath), `Presentation resource is not tracked: ${repositoryPath}`);
}

// Inspect only explicitly referenced packages; an unrelated directory is not a catalog entry.
for (const bundle of catalog.abilities.filter((ability) => ability.type === "bundle")) {
  for (const member of bundle.config.members) {
    if (!member.source) continue;
    assert.equal(catalog.schemaVersion, 3);
    const descriptor = readJson(packageFile(root, `${member.source.path}/ability.json`));
    assert.equal(descriptor.type, member.type);
    assert.equal(descriptor.slug, member.slug);
    if (bySlug.has(member.slug)) {
      assert.equal(bySlug.get(member.slug).source.path, member.source.path);
    } else {
      assert.equal("config" in descriptor, false);
      assert.equal("source" in descriptor, false);
      bySlug.set(member.slug, { ...descriptor, source: member.source, minAppVersion: member.minAppVersion });
    }
  }
}

// CI 只构建尚未发布的插件版本；已发布版本的制品在它发布那次已经检查过，本次没有 dist/ 可查。
// 找不到构建记录（例如本地用 --output 指到别处）时按全部已构建处理，保持原有的严格检查。
const publicationPath = resolve(root, ".marketplace-build/publication.json");
const builtSlugs = existsSync(publicationPath)
  ? new Set(readJson(publicationPath).packages.map((item) => item.slug))
  : null;
const builtThisRun = (slug) => builtSlugs === null || builtSlugs.has(slug);

function packageFile(directory, path) {
  assert.equal(typeof path, "string");
  const target = resolve(directory, path);
  const rel = relative(directory, target);
  assert.ok(rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`), path);
  assert.ok(existsSync(target), `Missing package resource: ${path}`);
  assert.equal(lstatSync(target).isSymbolicLink(), false, path);
  return target;
}

test("plugin sources declare compatibility without tracking releases or build output", () => {
  assert.equal(catalog.schemaVersion, 3);
  assert.equal(catalog.minAppVersion, "0.5.59");
  for (const ability of bySlug.values()) {
    if (ability.type !== "plugin") continue;
    const source = packageFile(root, ability.source.path);
    const plugin = readJson(packageFile(source, "plugin.json"));
    assert.equal(ability.version, plugin.version);
    assert.match(ability.minAppVersion, /^\d+\.\d+\.\d+$/u);
    assert.equal(ability.releases, undefined);
    const tracked = execFileSync("git", ["ls-files", "--", `${ability.source.path}/dist`, `${ability.source.path}/release`], {
      cwd: root, encoding: "utf8",
    }).trim();
    assert.equal(tracked, "", `${ability.slug} build output is still tracked`);
  }
});

test("catalog identities are unique and display names do not contain ability types", () => {
  assert.equal(new Set(catalog.abilities.map((ability) => ability.slug)).size, catalog.abilities.length);
  for (const ability of bySlug.values()) {
    const names = [ability.name, ...Object.values(ability.detail?.i18n ?? {}).map((locale) => locale.name)];
    for (const name of names) {
      assert.ok(name?.trim(), ability.slug);
      assert.doesNotMatch(name, /\b(?:mcp|skill|plugin|bundle)\b|技能|插件|套装/iu, ability.slug);
    }
  }
});

test("categorized entries have consistent Chinese and English group labels", () => {
  const labels = new Map();
  for (const ability of bySlug.values()) {
    if (!ability.category) continue;
    assert.ok(ability.categoryI18n?.zh?.trim(), ability.slug);
    assert.ok(ability.categoryI18n?.en?.trim(), ability.slug);
    if (labels.has(ability.category)) {
      assert.deepEqual(ability.categoryI18n, labels.get(ability.category));
    }
    labels.set(ability.category, ability.categoryI18n);
  }
});

for (const ability of bySlug.values()) {
  test(`${ability.slug}: package identity and bilingual presentation resources match the catalog`, () => {
    const directory = packageFile(root, ability.source.path);
    const presentation = readJson(packageFile(directory, "ability.json"));
    for (const field of ["slug", "type", "version"]) {
      assert.equal(presentation[field], ability[field], field);
    }
    assert.ok(ability.detail?.i18n?.zh?.description?.trim());
    const detail = presentation.detail;
    assert.ok(detail.i18n?.zh?.path);
    for (const source of [detail, ...Object.values(detail.i18n)]) {
      const path = packageFile(directory, source.path);
      assertTrackedPresentationResource(path);
      if ((source.format ?? detail.format) === "blocks") {
        const document = readJson(path);
        assert.equal(document.schemaVersion, 1);
        assert.ok(document.blocks.length > 0);
      } else {
        assert.ok(readFileSync(path, "utf8").trim());
      }
      if (source.fallback) assertTrackedPresentationResource(packageFile(directory, source.fallback));
    }
    if (!/^(?:solar:|https:\/\/)/.test(presentation.icon)) {
      assertTrackedPresentationResource(packageFile(directory, presentation.icon));
    }
    if (ability.type === "mcp") {
      assert.equal("config" in ability, false);
      const mcp = readJson(packageFile(directory, "mcp.json"));
      assert.equal(mcp.slug, ability.slug);
      assert.equal(mcp.version, ability.version);
    }
    if (ability.type === "skill") {
      const skill = readFileSync(packageFile(directory, "SKILL.md"), "utf8");
      const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---/u)?.[1];
      assert.ok(frontmatter);
      const scalar = (key) => frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, "mu"))?.[1]
        .trim().replace(/^(["'])(.*)\1$/u, "$2");
      assert.equal(scalar("name"), ability.slug);
      assert.equal(scalar("version"), ability.version);
    }
  });
}

test("bundles resolve distinct, separately installable packages without requiring independent listings", () => {
  for (const bundle of catalog.abilities.filter((ability) => ability.type === "bundle")) {
    const seen = new Set();
    assert.ok(bundle.config.members.length > 0);
    for (const member of bundle.config.members) {
      assert.ok(["skill", "mcp", "plugin"].includes(member.type));
      assert.equal(bySlug.get(member.slug)?.type, member.type);
      assert.equal(seen.has(member.slug), false);
      seen.add(member.slug);
    }
  }
});

test("Feishu provides the official CLI lifecycle without adding an Action, MCP server or Agent tool", () => {
  const ability = bySlug.get("feishu");
  assert.equal(ability?.type, "plugin");
  const directory = packageFile(root, ability.source.path);
  const plugin = readJson(packageFile(directory, "plugin.json"));
  assert.deepEqual(plugin.providers, {
    cli: [{
      id: "lark-cli",
      command: "lark-cli",
      probe: { args: ["--version"], timeoutMs: 10000 },
      install: {
        command: "npx",
        args: ["-y", "@larksuite/cli@latest", "install"],
        timeoutMs: 600000,
      },
    }],
  });
  assert.equal("commands" in plugin, false);
  assert.equal("mcpServers" in plugin, false);
  assert.equal("tools" in plugin.agent, false);
  assert.ok(plugin.permissions.includes("ui.slot.ability-detail"));

  const skill = readFileSync(packageFile(directory, "agent/skills/feishu/SKILL.md"), "utf8");
  assert.match(skill, /lark-cli skills list/u);
  assert.match(skill, /lark-cli skills read <skill-name>/u);
  assert.match(skill, /existing shell/u);
  assert.match(skill, /Do not invent a Vetta tool or MCP layer/u);

  for (const detailPath of ["detail.json", "detail.zh.json"]) {
    const text = JSON.stringify(readJson(packageFile(directory, detailPath)));
    assert.match(text, /lark-cli/u);
    assert.match(text, /QR|二维码/u);
    assert.match(text, /Secret/u);
  }
});

test("Shimo ships its reader Skills inside the plugin package", () => {
  const ability = bySlug.get("shimo-reader");
  assert.equal(ability?.type, "plugin");
  const directory = packageFile(root, ability.source.path);
  const packageJson = readJson(packageFile(directory, "package.json"));
  assert.equal(packageJson.devDependencies["@vetta-org/ui"], "^0.1.1");
  const plugin = readJson(packageFile(directory, "plugin.json"));
  assert.ok(plugin.permissions.includes("agent.skills.control"));
  assert.ok(plugin.permissions.includes("ai.models.list"));
  assert.ok(plugin.permissions.includes("ai.complete"));
  assert.equal(plugin.permissions.includes("agent.session.read"), false);
  assert.equal(plugin.permissions.includes("agent.session.write"), false);
  assert.deepEqual(plugin.styles, ["dist/style.css"]);
  if (builtThisRun("shimo-reader")) packageFile(directory, "dist/style.css");
  assert.equal(readJson(packageFile(directory, "locales/en.json")).name, "Shimo");
  assert.equal(readJson(packageFile(directory, "locales/zh.json")).name, "拾墨");
    assert.deepEqual(plugin.agent?.skillPaths, [
      "agent/skills/shimo-reading-coach",
      "agent/skills/shimo-poetry-analysis",
      "agent/skills/shimo-reading-records",
    ]);
    packageFile(directory, "src/reader/useReaderController.ts");
    packageFile(directory, "src/reader/components/NoteComposer.tsx");
    packageFile(directory, "src/reader/components/PdfReader.tsx");
    const readerSources = readdirSync(packageFile(directory, "src/reader/components"))
      .filter((name) => name.endsWith(".tsx") && !name.endsWith(".test.tsx"))
      .map((name) => readFileSync(packageFile(directory, `src/reader/components/${name}`), "utf8"))
      .join("\n");
    assert.doesNotMatch(readerSources, /window\.prompt/u);
    assert.match(readerSources, /from "@vetta-org\/ui"/u);
    // Native filter buttons have an explicit type and keyboard semantics; text inputs use the UI package.
    assert.doesNotMatch(readerSources, /<(?:input|select)\b/u);
    assert.equal(existsSync(resolve(directory, "src/reader/components/icons.tsx")), false);

  const skillContracts = [
    ["agent/skills/shimo-reading-coach/SKILL.md", /selected reading model/u],
    ["agent/skills/shimo-poetry-analysis/SKILL.md", /Pinyin belongs above/u],
    ["agent/skills/shimo-reading-records/SKILL.md", /material title/u],
  ];
  for (const [path, marker] of skillContracts) {
    assert.match(readFileSync(packageFile(directory, path), "utf8"), marker);
  }
  const bundle = bySlug.get("shimo");
  assert.deepEqual(bundle.config.members.map((member) => member.slug), ["shimo-reader", "pdf"]);
});

test("CLIProxyAPI keeps service-specific behavior in the marketplace plugin and pins a six-platform runtime set", () => {
  const ability = bySlug.get("cli-proxy-api");
  assert.equal(ability?.type, "plugin");
  assert.equal(catalog.minAppVersion, "0.5.59");
  const directory = packageFile(root, ability.source.path);
  const presentation = readJson(packageFile(directory, "ability.json"));
  assert.equal(presentation.icon, "assets/icon.png");
  const icon = readFileSync(packageFile(directory, presentation.icon));
  assert.equal(icon.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const plugin = readJson(packageFile(directory, "plugin.json"));
  assert.equal(plugin.pluginApiVersion, "^2.4.0");
  assert.deepEqual(plugin.permissions.sort(), ["media.provider.register", "models.manage", "network.fetch", "shell.openExternal", "storage.read", "storage.write", "ui.slot.ability-detail", "ui.slot.workspace-view"]);
  assert.deepEqual(plugin.network.allowedHosts.sort(), ["github.com", "release-assets.githubusercontent.com"]);

  const services = plugin.providers?.services;
  assert.equal(services?.length, 1);
  const service = services[0];
  assert.equal(service.id, "proxy");
  const upstream = readJson(packageFile(directory, "upstream.json"));
  const runtimeLock = readJson(packageFile(directory, "runtime-lock.json"));
  assert.equal(service.runtime.version, `${upstream.core.version}+gemini.${upstream.providerPlugins["gemini-cli"].version}`);
  assert.equal(runtimeLock.version, service.runtime.version);
  assert.equal(service.templates[0].mode, "render");
  assert.deepEqual(service.health.readiness, { mode: "plugin" });
  assert.ok(service.process.args.includes("${VETTA_SERVICE_CACHE_DIR}/config.yaml"));
  assert.deepEqual(Object.keys(service.runtime.platforms).sort(), [
    "darwin-arm64",
    "darwin-x64",
    "linux-arm64",
    "linux-x64",
    "win32-arm64",
    "win32-x64",
  ]);
  for (const [platform, definition] of Object.entries(service.runtime.platforms)) {
    assert.equal(definition.artifacts.length, 2, platform);
    assert.equal(new Set(definition.artifacts.map((artifact) => artifact.destination)).size, 2, platform);
    assert.equal(runtimeLock.platforms[platform].length, 2, platform);
    for (const [index, artifact] of definition.artifacts.entries()) {
      assert.equal("url" in artifact, false, platform);
      assert.match(artifact.sha256, /^[a-f0-9]{64}$/u, platform);
      assert.ok(["zip", "tar.gz"].includes(artifact.archive), platform);
      const source = runtimeLock.platforms[platform][index];
      assert.equal(source.destination, artifact.destination, platform);
      assert.equal(source.sha256, artifact.sha256, platform);
      assert.match(source.url, /^https:\/\/github\.com\/router-for-me\//u, platform);
      assert.doesNotMatch(source.url, /latest|no-plugin/u, platform);
    }
  }
  assert.deepEqual(service.credentials.map((item) => item.id).sort(), ["api-key", "management-key"]);
  assert.equal(service.health.path, "/v1/models");
  assert.equal(service.health.credentialId, "api-key");

  const template = readFileSync(packageFile(directory, "assets/config.yaml.tpl"), "utf8");
  if (builtThisRun("cli-proxy-api")) {
    assert.equal(readFileSync(packageFile(directory, service.templates[0].source), "utf8"), template);
    const federation = readJson(packageFile(directory, plugin.entry));
    assert.equal(federation.name, plugin.moduleFederation.remoteName);
    assert.deepEqual(plugin.styles, ["dist/style.css"]);
    packageFile(directory, "dist/style.css");
    const productionModules = federation.metaData.remoteEntry.path
      ? [packageFile(directory, `${federation.metaData.remoteEntry.path}/${federation.metaData.remoteEntry.name}`)]
      : [];
    for (const asset of federation.exposes.flatMap((entry) => entry.assets.js.sync)) {
      productionModules.push(packageFile(directory, `dist/${asset}`));
    }
    const productionCode = productionModules.map((path) => readFileSync(path, "utf8")).join("\n");
    assert.doesNotMatch(productionCode, /["']\/assets\/(?:gemini-cli|codex|claude|antigravity|kimi|xai)-/u);
    // plugin-vite 0.2.0 起小体积资源在生产构建内联成 data URL，六个 provider 图标因此不再
    // 落成独立 .svg 文件。这条断言要保的是「图标不经过任何 URL 解析、不会落到宿主 origin」，
    // 内联比原先的 new URL(..., import.meta.url) 更彻底地满足它。
    const inlinedProviderIcons = Array.from(
      productionCode.matchAll(/data:image\/svg\+xml,%3csvg[^"`]*?viewBox='0%200%2024%2024'/gu),
      (match) => match[0],
    );
    assert.ok(inlinedProviderIcons.length >= 6, `expected the provider icons to be inlined, got ${inlinedProviderIcons.length}`);
    const iconProvenance = readJson(packageFile(directory, "dist/assets/providers/lobe-icons.json"));
    assert.equal(iconProvenance.package, "@lobehub/icons-static-svg");
    assert.equal(iconProvenance.version, "1.94.0");
    assert.equal(Object.keys(iconProvenance.icons).length, 6);
    assert.match(readFileSync(packageFile(directory, "dist/assets/providers/LOBE-ICONS-LICENSE"), "utf8"), /MIT License/u);
    for (const detail of ["detail.json", "detail.zh.json"]) {
      assert.deepEqual(readJson(packageFile(directory, `dist/assets/${detail}`)), readJson(packageFile(directory, detail)));
    }
  }
  assert.match(template, /host: "127\.0\.0\.1"/u);
  assert.match(template, /allow-remote: false/u);
  assert.match(template, /disable-control-panel: true/u);
  assert.match(template, /passthrough-headers: true/u);
  assert.match(template, /request-retry: 0/u);
  assert.match(template, /max-retry-credentials: 1/u);
  assert.match(template, /max-retry-interval: 0/u);
  assert.match(template, /routing:[\s\S]*session-affinity: true/u);
  assert.match(template, /routing:[\s\S]*session-affinity-ttl: "1h"/u);
  assert.match(template, /^config-version: 8/mu);
  assert.match(template, /routing:[\s\S]*session-affinity-subagents: true/u);
  assert.match(template, /oauth:[\s\S]*antigravity-credits: false/u);
  assert.doesNotMatch(template, /quota-exceeded|remote-management/u);
  assert.match(template, /plugins:[\s\S]*gemini-cli:/u);
  assert.doesNotMatch(template, /0\.0\.0\.0/u);

  const providerContract = readFileSync(packageFile(directory, "src/provider-contract.ts"), "utf8");
  for (const provider of ["gemini-cli", "codex", "claude", "antigravity", "kimi", "xai", "meta", "devin", "kimi-ai"]) {
    assert.ok(providerContract.includes(`/v8/management/oauth/auth-url?provider=${provider}`));
  }

  const integration = ["src/index.tsx", "src/features/service/components/proxy-setup-slot.tsx", "src/features/console/hooks/use-proxy-console.ts", "src/features/console/components/proxy-workspace-view.tsx", "src/model-selection.ts", "src/provider-pools.ts", "src/media-provider.ts", "src/quota-probe.ts", "src/proxy-client.ts", "src/runtime-provisioner.ts"].map((path) => readFileSync(packageFile(directory, path), "utf8")).join("\n");
  assert.match(integration, /\/v8\/management\/oauth\/status/u);
  assert.match(integration, /\/v8\/management\/oauth\/session/u);
  assert.match(integration, /\/v8\/management\/credentials/u);
  assert.match(integration, /google-generative-ai/u);
  assert.match(integration, /anthropic-messages/u);
  assert.match(integration, /openai-responses/u);
  assert.match(integration, /openai-completions/u);
  assert.match(integration, /network\.request/u);
  assert.match(integration, /services\.install/u);
  // Models must carry the upstream context window; without it the host silently
  // falls back to 128k and 1M-token models are published eight times too small.
  assert.match(integration, /\/v8\/management\/routing\/model-definitions/u);
  assert.match(integration, /contextWindow/u);
  assert.match(integration, /registerWorkspaceView/u);
  // Quota is read through the gateway, which substitutes the token: the plugin
  // must never carry a provider credential itself.
  assert.match(integration, /\/v8\/management\/requests\/api-call/u);
  assert.match(integration, /\$TOKEN\$/u);
  // The published set is chosen by the user and must survive a restart, or the
  // service's own sync would put the unticked models back on the next start.
  assert.match(integration, /published-models/u);
  assert.match(integration, /modelRouteKey/u);
  assert.match(integration, /buildProviderPools/u);
  assert.match(integration, /\/v1\/images\/generations/u);
  assert.match(integration, /:generateContent/u);
  assert.match(integration, /readInput/u);

  if (builtThisRun("cli-proxy-api")) packageFile(directory, plugin.entry);
  packageFile(directory, "upstream.json");
  packageFile(directory, "LICENSE");
});

test("Notion uses the official hosted endpoint with user browser authorization only", () => {
  const ability = bySlug.get("notion");
  assert.equal(ability?.type, "mcp");
  assert.equal(ability.author, "Notion");
  const directory = packageFile(root, ability.source.path);
  const presentation = readJson(packageFile(directory, "ability.json"));
  assert.equal(presentation.icon, "https://www.notion.so/images/favicon.ico");

  const mcp = readJson(packageFile(directory, "mcp.json"));
  assert.deepEqual(mcp.server, {
    type: "http",
    url: "https://mcp.notion.com/mcp",
  });
  assert.deepEqual(mcp.parameters, []);
  assert.equal(mcp.browserAuth, true);
  assert.equal("runtime" in mcp, false);

  for (const detailPath of ["detail.json", "detail.zh.json"]) {
    const text = JSON.stringify(readJson(packageFile(directory, detailPath)));
    assert.match(text, /browser|浏览器/u);
    assert.match(text, /no developer token|无需开发者 Token/u);
    assert.match(text, /workspace|工作区/u);
  }
});

test("deed.page uses its hosted endpoint, a bundled icon and an optional secret owner token", () => {
  const ability = bySlug.get("deed-page");
  assert.equal(ability?.type, "mcp");
  assert.equal(ability.author, "Avatar 8 LLC / @f-o-x11");
  const directory = packageFile(root, ability.source.path);
  const presentation = readJson(packageFile(directory, "ability.json"));
  assert.equal(presentation.icon, "assets/icon.svg");
  const icon = readFileSync(packageFile(directory, presentation.icon), "utf8");
  assert.match(icon, /^<svg[\s>]/u);
  assert.doesNotMatch(icon, /<script|\bon\w+=|href=/iu);

  const mcp = readJson(packageFile(directory, "mcp.json"));
  assert.deepEqual(mcp.server, {
    type: "http",
    url: "https://deed.page/mcp",
  });
  assert.equal(mcp.parameters.length, 1);
  const [token] = mcp.parameters;
  assert.equal(token.key, "Authorization");
  assert.equal(token.required, false);
  assert.equal(token.secret, true);
  assert.equal(token.valueTemplate, "Bearer {value}");
  assert.equal(mcp.browserAuth, false);
  assert.equal("runtime" in mcp, false);
  assert.equal("autoApprove" in mcp.server, false);

  for (const path of ["README.md", "README.zh.md"]) {
    const text = readFileSync(packageFile(directory, path), "utf8");
    assert.doesNotMatch(text, /permanent|长期保留|永久/u, path);
    assert.match(text, /no scheduled expiry|没有预定到期时间/u, path);
  }

  for (const path of ["detail.json", "detail.zh.json"]) {
    const { blocks } = readJson(packageFile(directory, path));
    const text = JSON.stringify(blocks);
    assert.match(text, /public|公开/u);
    assert.match(text, /payment|付款/u);
    assert.match(text, /confirm|确认/u);
    const showcase = blocks.find((block) => block.type === "showcase");
    assert.match(showcase.showcase.assistant_reply, /private|私密/u);
    assert.match(showcase.showcase.assistant_reply, /connection settings|连接设置/u);
  }
});

test("Cloudflare is one listed bundle with five independently installable members", () => {
  const bundle = bySlug.get("cloudflare-developer-platform");
  assert.equal(bundle?.type, "bundle");
  assert.deepEqual(bundle.config.members, [
    { type: "skill", slug: "cloudflare", source: { path: "abilities/skills/cloudflare" } },
    { type: "skill", slug: "wrangler", source: { path: "abilities/skills/wrangler" } },
    { type: "skill", slug: "workers-best-practices", source: { path: "abilities/skills/workers-best-practices" } },
    { type: "mcp", slug: "cloudflare-docs", source: { path: "abilities/mcp/cloudflare-docs" } },
    { type: "mcp", slug: "cloudflare-api", source: { path: "abilities/mcp/cloudflare-api" } },
  ]);

  const listed = new Set(catalog.abilities.map((ability) => ability.slug));
  assert.equal(listed.has(bundle.slug), true);
  for (const member of bundle.config.members) {
    assert.equal(listed.has(member.slug), false, member.slug);
    const ability = bySlug.get(member.slug);
    assert.equal(ability.version, "1.0.0");
    assert.equal(ability.configVersion, 1);
    assert.deepEqual(ability.categoryI18n, { zh: "开发", en: "Development" });
  }
});

test("Cloudflare skills retain pinned official sources, licenses and the project-local Wrangler contract", () => {
  const revision = "f96bff754e428838818017f75817f0f9428acd48";
  const licenseSha256 = "58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd";
  const sourcePaths = new Map([
    ["cloudflare", "skills/cloudflare"],
    ["wrangler", "skills/wrangler"],
    ["workers-best-practices", "skills/workers-best-practices"],
  ]);
  const officialLogo = readFileSync(packageFile(root, "abilities/bundles/cloudflare-developer-platform/assets/icon.svg"));

  for (const [slug, sourcePath] of sourcePaths) {
    const ability = bySlug.get(slug);
    const directory = packageFile(root, ability.source.path);
    const provenance = readJson(packageFile(directory, "upstream.json"));
    assert.equal(provenance.repository, "https://github.com/cloudflare/skills");
    assert.equal(provenance.revision, revision);
    assert.equal(provenance.sourcePath, sourcePath);
    assert.equal(provenance.license, "Apache-2.0");
    assert.equal(provenance.licenseSha256, licenseSha256);
    const license = readFileSync(packageFile(directory, "LICENSE"), "utf8").replace(/\r\n/gu, "\n");
    assert.equal(createHash("sha256").update(license).digest("hex"), licenseSha256);
    assert.deepEqual(readFileSync(packageFile(directory, "assets/icon.svg")), officialLogo);
  }

  const wrangler = readFileSync(packageFile(root, "abilities/skills/wrangler/SKILL.md"), "utf8");
  assert.match(wrangler, /npm install -D wrangler@latest/u);
  assert.doesNotMatch(wrangler, /npm install -g/u);
});

test("Cloudflare hosted MCP connections separate public documentation from browser-authorized account access", () => {
  const docsDirectory = packageFile(root, bySlug.get("cloudflare-docs").source.path);
  const docs = readJson(packageFile(docsDirectory, "mcp.json"));
  assert.deepEqual(docs.server, {
    type: "http",
    url: "https://docs.mcp.cloudflare.com/mcp",
  });
  assert.deepEqual(docs.parameters, []);
  assert.equal(docs.browserAuth, false);
  assert.equal("runtime" in docs, false);

  const apiDirectory = packageFile(root, bySlug.get("cloudflare-api").source.path);
  const api = readJson(packageFile(apiDirectory, "mcp.json"));
  assert.deepEqual(api.server, {
    type: "http",
    url: "https://mcp.cloudflare.com/mcp",
  });
  assert.deepEqual(api.parameters, []);
  assert.equal(api.browserAuth, true);
  assert.equal("runtime" in api, false);
  assert.equal("autoApprove" in api, false);
  assert.equal("headers" in api.server, false);

  for (const path of ["detail.json", "detail.zh.json"]) {
    const docsText = JSON.stringify(readJson(packageFile(docsDirectory, path)));
    assert.match(docsText, /public|公开/u);
    assert.match(docsText, /does not grant access|不会获得.*账号/u);

    const apiText = JSON.stringify(readJson(packageFile(apiDirectory, path)));
    assert.match(apiText, /browser|浏览器/u);
    assert.match(apiText, /least-privilege|最小权限/u);
    assert.match(apiText, /charges|费用/u);
  }
});

for (const slug of [
  "cloudflare-developer-platform",
  "cloudflare",
  "wrangler",
  "workers-best-practices",
  "cloudflare-docs",
  "cloudflare-api",
]) {
  test(`${slug}: Cloudflare details provide a short Vetta journey in both languages`, () => {
    const ability = bySlug.get(slug);
    const directory = packageFile(root, ability.source.path);
    const presentation = readJson(packageFile(directory, "ability.json"));
    const detail = presentation.detail;
    for (const source of [detail, detail.i18n.zh]) {
      assert.equal(source.format ?? detail.format, "blocks");
      assert.equal(source.fallback, undefined);
      const { blocks } = readJson(packageFile(directory, source.path));
      assert.ok(blocks.some((block) => block.type === "hero"));
      assert.ok(blocks.some((block) => block.type === "showcase"));
      const steps = blocks.find((block) => block.type === "steps");
      assert.ok(steps?.items.length > 0 && steps.items.length <= 3);
      assert.match(JSON.stringify(blocks), /Vetta/u);
    }
  });
}

test("Zhihu research combines its guide with a pinned, credential-parameterized search server", () => {
  const bundle = bySlug.get("zhihu-research");
  assert.equal(bundle?.type, "bundle");
  assert.deepEqual(bundle.config.members, [
    { type: "skill", slug: "zhihu-search", source: { path: "abilities/skills/zhihu-search" } },
    { type: "mcp", slug: "zhihu-search-mcp", source: { path: "abilities/mcp/zhihu-search-mcp" } },
  ]);
  const ability = bySlug.get("zhihu-search-mcp");
  const mcp = readJson(packageFile(root, `${ability.source.path}/mcp.json`));
  assert.deepEqual(mcp.server, {
    type: "stdio",
    command: "uvx",
    args: ["--from", "zhihu-search==2.0.0", "zhihu-search", "serve", "--tools", "compact"],
  });
  assert.deepEqual(mcp.parameters, [{
    key: "ZHIHU_ACCESS_SECRET",
    label: "Zhihu Access Secret",
    required: true,
    secret: true,
    helpUrl: "https://developer.zhihu.com/",
  }]);
  assert.equal(mcp.browserAuth, false);
  assert.equal("runtime" in mcp, false);
});

test("Xiaohongshu plugin owns its managed service, account UI and service-backed MCP", () => {
  const ability = bySlug.get("xiaohongshu");
  assert.ok(ability);
  assert.equal(ability.type, "plugin");
  assert.equal(ability.configVersion, 1);
  const plugin = readJson(packageFile(root, `${ability.source.path}/plugin.json`));
  assert.equal(plugin.id, "xiaohongshu");
  assert.equal(plugin.providers.services[0].runtime.kind, "host-node");
  assert.equal(plugin.providers.services[0].runtime.entry, "service/dist/main.js");
  assert.deepEqual(plugin.providers.services[0].process, {
    args: [],
    env: {
      VETTA_SERVICE_PORT: "${VETTA_SERVICE_PORT}",
      VETTA_SERVICE_DATA_DIR: "${VETTA_SERVICE_DATA_DIR}",
      XHS_HEADLESS: "false",
    },
  });
  assert.ok(existsSync(packageFile(root, `${ability.source.path}/service/src/main.ts`)));
  assert.deepEqual(plugin.agent.mcpServers.xiaohongshu, {
    type: "service",
    serviceId: "xhs",
    path: "/mcp",
    displayName: "Xiaohongshu tools",
    description: "Use a selected Xiaohongshu account for search, note and interaction operations; omit account_id to use the active account.",
  });
  const qrSource = readFileSync(packageFile(root, `${ability.source.path}/src/features/account-connection/services/qr-code.ts`), "utf8");
  assert.match(qrSource, /from "qrcode"/);
  assert.doesNotMatch(qrSource, /createQrCode/);
});

test("Billion Context runs a pinned, self-contained proxy and credits its author on every user-facing surface", () => {
  const ability = bySlug.get("vetta-billion-context");
  assert.equal(ability?.type, "plugin");
  assert.equal(ability.minAppVersion, "0.6.50");
  assert.deepEqual(ability.categoryI18n, { zh: "开发", en: "Development" });
  assert.ok(ability.detail.i18n.zh.name.trim() && ability.detail.i18n.zh.description.trim());
  const directory = packageFile(root, ability.source.path);
  const plugin = readJson(packageFile(directory, "plugin.json"));
  assert.equal(plugin.id, "vetta-billion-context");
  assert.equal(plugin.version, ability.version);
  assert.equal(ability.version, "0.2.0");
  for (const file of ["package.json", "ability.json"]) assert.equal(readJson(packageFile(directory, file)).version, ability.version, file);
  assert.equal(readJson(packageFile(directory, "package-lock.json")).packages[""].version, ability.version);
  assert.equal(plugin.pluginApiVersion, "^2.19.0");
  // Routes providers the user already configured; no provider of its own, no API keys in plugin hands.
  assert.deepEqual([...plugin.permissions].sort(), [
    "models.gateway", "shell.openExternal", "storage.read", "storage.write", "ui.slot.ability-detail", "ui.slot.workspace-view"
  ]);
  assert.equal("network" in plugin, false);
  assert.equal("agent" in plugin, false);
  const [service] = plugin.providers.services;
  assert.equal(service.runtime.kind, "host-node");
  assert.equal(service.runtime.entry, "service/node_modules/billion-context/dist/index.js");
  assert.deepEqual(service.process.args.slice(-1), ["--no-auto-update"]);
  assert.equal(service.process.env.XDG_CONFIG_HOME, "${VETTA_SERVICE_DATA_DIR}/config");
  const archive = readFileSync(packageFile(directory, "service/billion-context-service.zip"));
  const digest = createHash("sha256").update(archive).digest("hex");
  for (const [platform, definition] of Object.entries(service.runtime.platforms)) {
    assert.deepEqual(definition.artifacts, [{ sha256: digest, archive: "zip", destination: "service" }], platform);
  }
  const lock = readJson(packageFile(directory, "service/package-lock.json"));
  assert.equal(lock.packages["node_modules/billion-context"].version, "0.1.219");
  for (const file of ["README.md", "detail.json", "detail.zh.json", "LICENSE"]) {
    assert.match(readFileSync(packageFile(directory, file), "utf8"), /https:\/\/github\.com\/ranxianglei\/billion-context/u, file);
  }
  const constants = readFileSync(packageFile(directory, "src/constants.ts"), "utf8");
  assert.match(constants, /https:\/\/github\.com\/ranxianglei\/billion-context"/u);
  assert.match(constants, /https:\/\/github\.com\/ranxianglei\/acp-kernel"/u);
});

test("only the Zhihu bundle is independently listed; both members retain bilingual metadata and stable identities", () => {
  const listed = new Set(catalog.abilities.map((ability) => ability.slug));
  assert.equal(listed.has("zhihu-research"), true);
  for (const slug of ["zhihu-search", "zhihu-search-mcp"]) {
    assert.equal(listed.has(slug), false);
    const member = bySlug.get(slug);
    assert.equal(member.version, "2.0.0");
    assert.equal(member.configVersion, 1);
    assert.ok(member.name.trim());
    assert.ok(member.detail.i18n.zh.name.trim());
    assert.deepEqual(member.categoryI18n, { zh: "社交", en: "Social" });
  }
});

test("Zhihu guide pins CLI fallback, references local setup and preserves upstream provenance", () => {
  const ability = bySlug.get("zhihu-search");
  assert.equal(ability?.type, "skill");
  const directory = packageFile(root, ability.source.path);
  const skill = readFileSync(packageFile(directory, "SKILL.md"), "utf8");
  assert.match(skill, /zhihu-search-mcp/u);
  assert.match(skill, /uvx --from zhihu-search==2\.0\.0 zhihu-search search/u);
  assert.doesNotMatch(skill, /uvx (?!--from zhihu-search==2\.0\.0 zhihu-search)/u);
  assert.match(skill, /Never read Vetta.*credentials/u);
  const setup = readFileSync(packageFile(directory, "references/setup.md"), "utf8");
  assert.doesNotMatch(setup, /npx |install-skill|codex mcp|dsh plugin/u);
  assert.match(setup, /not shared with.*CLI/u);
  const license = readFileSync(packageFile(directory, "LICENSE"), "utf8");
  assert.match(license, /Star And Thank Author License/u);
  assert.match(license, /Copyright © 2026 Klarkxy/u);
  const provenance = readJson(packageFile(directory, "upstream.json"));
  assert.equal(provenance.repository, "https://github.com/klarkxy/zhihu-search");
  assert.match(provenance.revision, /^[a-f0-9]{40}$/u);
  for (const path of Object.keys(provenance.files)) packageFile(directory, path);
  assert.ok(dirname(directory).endsWith("skills"));
});

for (const slug of ["zhihu-research", "zhihu-search", "zhihu-search-mcp"]) {
  test(`${slug}: Vetta product details separate the user journey from integration instructions in both languages`, () => {
    const ability = bySlug.get(slug);
    const directory = packageFile(root, ability.source.path);
    const presentation = readJson(packageFile(directory, "ability.json"));
    const detail = presentation.detail;
    for (const source of [detail, detail.i18n.zh]) {
      assert.equal(source.format ?? detail.format, "blocks");
      assert.doesNotMatch(source.path, /README/iu);
      assert.equal(source.fallback, undefined, "Do not silently fall back to the technical README");
      const { blocks } = readJson(packageFile(directory, source.path));
      assert.ok(blocks.some((block) => block.type === "hero"));
      assert.ok(blocks.some((block) => block.type === "showcase"));
      const steps = blocks.find((block) => block.type === "steps");
      assert.ok(steps?.items.length > 0 && steps.items.length <= 3);
      const text = JSON.stringify(blocks);
      assert.match(text, /Vetta/u);
      assert.doesNotMatch(text, /uvx|--from|stdio|ZHIHU_ACCESS_SECRET|PyPI|SHA-256|configVersion/u);
      const links = blocks.filter((block) => block.type === "links").flatMap((block) => block.items);
      assert.ok(links.some((link) => link.href.includes("vetta-official-marketplace") && link.href.includes("README")));
      if (slug !== "zhihu-search") {
        assert.match(text, /\buv\b/u, "Do not hide the current runtime prerequisite");
        assert.match(text, /Access Secret/u, "Name the credential the installation dialog asks for");
        assert.ok(links.some((link) => link.href === "https://developer.zhihu.com/"));
        assert.ok(links.some((link) => link.href === "https://docs.astral.sh/uv/getting-started/installation/"));
      }
    }
  });
}

test("REA refuses to repackage upstream and keeps the conversation as its only surface", () => {
  const ability = bySlug.get("rea");
  assert.equal(ability?.type, "plugin");
  const directory = packageFile(root, ability.source.path);
  const plugin = readJson(packageFile(directory, "plugin.json"));
  const presentation = readJson(packageFile(directory, "ability.json"));

  // Upstream stays upstream: the server is launched from npm, never vendored.
  const server = plugin.agent?.mcpServers?.rea;
  assert.ok(server, "the bundled REA MCP server is what makes the plugin useful");
  assert.equal(server.command, "npx");
  assert.deepEqual(server.args, ["-y", "rea-agents@latest", "mcp"]);
  assert.equal(server.type, "stdio");

  // The differentiator is the case: tools to write it, hooks to fill it, a report
  // to take away. No page competes with the agent that already owns that flow.
  for (const permission of [
    "agent.tools.register",
    "agent.toolHandler.execute",
    "agent.hooks.register",
    "agent.hookHandler.execute",
  ]) {
    assert.ok(plugin.permissions.includes(permission), permission);
  }
  // The conversation is the interface. No page of its own: no workspace view, no
  // detail slot, no URL opening, no filesystem writes — the agent does those.
  for (const absent of ["ui.slot.workspace-view", "ui.slot.ability-detail", "shell.openExternal", "fs.write"]) {
    assert.equal(plugin.permissions.includes(absent), false, absent);
  }
  assert.equal(existsSync(resolve(directory, "src/features/case-board")), false);
  assert.equal(existsSync(resolve(directory, "src/features/readiness")), false);
  assert.equal(existsSync(resolve(directory, "src/shared")), false);
  assert.deepEqual(plugin.agent.skillPaths, ["agent/skills/rea-investigation"]);
  const skillPresentation = plugin.agent.skillPresentation;
  assert.equal(skillPresentation.skills["rea-investigation"].displayName, "%skill.investigation.name%");
  assert.equal(readJson(packageFile(directory, "locales/zh.json"))["skill.investigation.name"], "REA");
  packageFile(directory, "agent/skills/rea-investigation/SKILL.md");
  assert.equal(plugin.agent.agents?.[0]?.id, "rea-investigator");
  assert.equal(plugin.agent.agents[0].abilities, "own");
  packageFile(directory, plugin.agent.agents[0].avatar);
  packageFile(directory, plugin.agent.agents[0].systemPromptPath);

  // Only local probes: a reverse-engineering plugin must not ask for a shell.
  assert.deepEqual([...plugin.commands].sort(), ["java", "node", "npm", "rea"]);
  assert.equal("network" in plugin, false);
  for (const tool of ["case-open", "case-record", "case-status", "case-report"]) {
    packageFile(directory, `src/tools/${tool}.ts`);
  }

  // File-tree intake must cover bundle directories, or `.app` never matches.
  const intake = readFileSync(
    packageFile(directory, "src/features/target-intake/services/investigate-command.ts"),
    "utf8",
  );
  assert.match(intake, /resourceType: "file"/u);
  assert.match(intake, /resourceType: "directory"/u);
  assert.match(intake, /DIRECTORY_TARGET_EXTENSIONS = \[[\s\S]*?"app"/u);
  // Over-broad suffixes would put the entry on unrelated files.
  assert.doesNotMatch(intake, /"zip"|"dat"|"db"/u);

  // Card and plugin identity share the REA artwork, and nothing else declares an
  // icon: with no navigation entry there is no second glyph to keep in sync.
  assert.equal(presentation.icon, "assets/icon.png");
  assert.equal(plugin.icon, "assets/icon.png");
  const icon = readFileSync(packageFile(directory, plugin.icon));
  assert.equal(icon.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const entry = readFileSync(packageFile(directory, "src/index.ts"), "utf8");
  assert.doesNotMatch(entry, /registerWorkspaceView|registerAbilityDetailSlot|style\.css/u);
  // No components, no stylesheet, no Tailwind: nothing to render means nothing to ship.
  assert.equal(existsSync(resolve(directory, "src/style.css")), false);
  assert.equal("styles" in plugin, false);

  for (const [path, markers] of [
    ["detail.json", [/REA/u, /evidence/u, /authoris|authoriz/u]],
    ["detail.zh.json", [/REA/u, /证据/u, /授权/u]],
  ]) {
    const text = JSON.stringify(readJson(packageFile(directory, path)));
    for (const marker of markers) assert.match(text, marker, `${path} ${marker}`);
    assert.doesNotMatch(text, /README/iu);
  }
});

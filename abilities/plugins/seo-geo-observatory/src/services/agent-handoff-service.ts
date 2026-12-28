import type { PluginContext } from "@vetta-org/plugin-sdk";
import type { AuditFinding, ObservatoryAlert, SiteProfile } from "../domain/observatory-types";

export function buildFindingFixPrompt(site: SiteProfile, finding: AuditFinding): string {
  const lines = [
    `Please fix this verified ${finding.domain.toUpperCase()} issue for site **${site.name}** (${site.primaryUrl}):`,
    "",
    `- **Check ID**: \`${finding.checkId}\``,
    `- **Issue**: ${finding.title} (${finding.severity}, confidence: ${finding.confidence})`,
    `- **Evidence URL**: ${finding.evidence.url}`,
    finding.evidence.statusCode ? `- **HTTP Status**: ${finding.evidence.statusCode}` : "",
    finding.evidence.header ? `- **Response Header**: \`${finding.evidence.header}\`` : "",
    finding.evidence.selector ? `- **Selector**: \`${finding.evidence.selector}\`` : "",
    finding.evidence.snippet ? `- **Observed Snippet**: ${finding.evidence.snippet}` : "",
    site.repoBinding?.rootPath ? `- **Bound Local Repo**: \`${site.repoBinding.rootPath}\`` : "",
    "",
    "### Required Action & Safety Guardrails",
    `1. Recommended direction: ${finding.fixSummary}`,
    "2. Show a minimal, additive diff/patch first. **Do NOT shorten or rewrite existing primary copy**; report before/after word count if touching content.",
    `3. **Verification criterion**: ${finding.verifyCriterion}`,
    "4. After applying the fix, re-run `seo_check_local_repo` or `seo_audit_site` to confirm the check passes.",
  ].filter(Boolean);
  return lines.join("\n");
}

export function buildAlertInvestigationPrompt(site: SiteProfile, alert: ObservatoryAlert): string {
  return [
    `Investigate and resolve this observatory alert for **${site.name}** (${site.primaryUrl}):`,
    "",
    `- **Alert**: ${alert.title} (${alert.severity} / ${alert.kind})`,
    `- **Detail**: ${alert.detail}`,
    site.repoBinding?.rootPath ? `- **Bound Local Repo**: \`${site.repoBinding.rootPath}\`` : "",
    "",
    "Please inspect evidence via `seo_observatory_overview` / `seo_crawler_radar` / `seo_audit_site`, identify the root cause, propose a safe minimal patch with diff preview, and specify how to verify resolution.",
  ]
    .filter(Boolean)
    .join("\n");
}

export type GuidedSetupFocus = "all" | "site" | "google" | "bing" | "baidu" | "cloudflare" | "geo" | "repo";

export function buildGuidedSetupPrompt(options: {
  locale: string;
  site?: SiteProfile | null;
  focus?: GuidedSetupFocus;
}): string {
  const isZh = options.locale.startsWith("zh");
  const focus = options.focus ?? "all";
  const siteCtx = options.site
    ? isZh
      ? `当前选中的站点是「${options.site.name}」（${options.site.primaryUrl}，siteId: ${options.site.id}）。`
      : `Current active site: "${options.site.name}" (${options.site.primaryUrl}, siteId: ${options.site.id}).`
    : isZh
      ? "观测台里还没有添加站点。"
      : "No site has been added to the observatory yet.";

  if (isZh) {
    const focusMap: Record<GuidedSetupFocus, string> = {
      all: "从头到尾手把手带我完成配置（站点、项目绑定、搜索引擎/Cloudflare 接入、GEO 提示词与竞品）",
      site: "帮我添加或修改站点，并从我的 Vetta 侧边栏项目里选一个绑定",
      google: "手把手带我接通 Google Search Console 和 PageSpeed / CrUX",
      bing: "手把手带我接通 Bing 站长工具并自动开启 IndexNow 秒推送",
      baidu: "手把手带我配置百度普通收录推送并教我怎么看百度索引快照",
      cloudflare: "手把手带我用 1 个 Token 接通 Cloudflare 真实搜索与 AI 爬虫雷达",
      geo: "帮我自动生成品牌的 GEO 探针提问词和竞品名单，并跑第一轮 AI 可见度探测",
      repo: "帮我从 Vetta 侧边栏项目里找到这个网站对应的代码仓并自动绑定",
    };
    return [
      "@skill:seo-geo-observatory-setup",
      `请你作为我的专属配置助手，把我当完全不懂技术的小白，一步一步带我完成 SEO 与 GEO 观测台配置。`,
      `本次目标：${focusMap[focus]}。`,
      siteCtx,
      "请先用工具检查当前配置状态和我的 Vetta 项目，然后用最通俗的大白话向我提第一个简单问题（一次只问一件事，能帮我自动操作的全都直接调用插件工具帮我配好）。",
    ].join("\n");
  }

  const focusMapEn: Record<GuidedSetupFocus, string> = {
    all: "walk me step-by-step through full setup (site, workspace project binding, search/Cloudflare connections, GEO prompts & competitors)",
    site: "help me add/edit a site and pick the right local project from my Vetta sidebar",
    google: "walk me through connecting Google Search Console and PageSpeed/CrUX",
    bing: "walk me through connecting Bing Webmaster Tools and setting up IndexNow",
    baidu: "walk me through setting up Baidu Normal Push and console snapshots",
    cloudflare: "walk me through connecting Cloudflare Crawler Radar with just an API Token",
    geo: "automatically draft my brand's GEO visibility prompts and competitors and run the first probe",
    repo: "find the matching project from my Vetta sidebar and bind it to this site",
  };
  return [
    "@skill:seo-geo-observatory-setup",
    "Please act as my friendly beginner setup assistant for SEO & GEO Observatory.",
    `Goal: ${focusMapEn[focus]}.`,
    siteCtx,
    "First inspect my current plugin config and workspace projects via tools, then ask me one simple plain-language question at a time and apply every configuration change directly using the plugin tools.",
  ].join("\n");
}

export async function handoffPromptToAgent(
  ctx: PluginContext,
  prompt: string,
  preferredCwd?: string,
): Promise<{ ok: boolean; status: string; message?: string }> {
  if (!ctx.permissions.has("agent.session.write")) {
    throw new Error("Missing agent.session.write permission to hand off task to Agent.");
  }

  try {
    if (preferredCwd) {
      await ctx.conversation.createSession(preferredCwd, { navigate: true });
      const res = await ctx.conversation.sendPrompt(prompt);
      if (res.status === "failed") {
        throw new Error(res.error?.message || "sendPrompt failed");
      }
      return { ok: true, status: res.status };
    }

    try {
      const res = await ctx.conversation.sendPrompt(prompt);
      if (res.status === "failed") {
        throw new Error(res.error?.message || "sendPrompt failed");
      }
      return { ok: true, status: res.status };
    } catch {
      // No active conversation: fall back to filling input bar if available
      ctx.conversation.insertText(prompt);
      return { ok: true, status: "inserted" };
    }
  } catch (error) {
    ctx.ui.notify({
      message: ctx.i18n.t("errors.handoffFailed"),
      error,
    });
    return {
      ok: false,
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

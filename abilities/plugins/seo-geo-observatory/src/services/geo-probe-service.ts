import type { PluginContext } from "@vetta-org/plugin-sdk";
import type {
  BrandProfile,
  GeoCitationCheck,
  GeoProbeRun,
  GeoPromptItem,
  SiteProfile,
} from "../domain/observatory-types";
import { fetchTextSafe } from "./safe-http-client";

function countCaseInsensitive(text: string, terms: string[]): { count: number; firstIndex: number } {
  const lower = text.toLowerCase();
  let total = 0;
  let firstIndex = -1;
  for (const term of terms) {
    const clean = term.trim().toLowerCase();
    if (!clean || clean.length < 2) continue;
    let idx = lower.indexOf(clean);
    while (idx !== -1) {
      total += 1;
      if (firstIndex === -1 || idx < firstIndex) firstIndex = idx;
      idx = lower.indexOf(clean, idx + clean.length);
    }
  }
  return { count: total, firstIndex };
}

function classifySentiment(text: string, brandMentioned: boolean): GeoProbeRun["sentiment"] {
  if (!brandMentioned) return "neutral";
  const lower = text.toLowerCase();
  const positiveHits = (lower.match(/\b(best|leading|recommended|strong|popular|fast|reliable|top|excellent)\b|推荐|优秀|领先|强大|好用/g) ?? []).length;
  const negativeHits = (lower.match(/\b(limited|expensive|slow|outdated|weak|avoid|issue|drawback)\b|缺点|局限|较贵|不足|不稳定/g) ?? []).length;
  if (positiveHits > 0 && negativeHits > 0) return "mixed";
  if (positiveHits > negativeHits) return "positive";
  if (negativeHits > positiveHits) return "negative";
  return "neutral";
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)>"'`\]]+/g) ?? [];
  const unique = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, "");
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        unique.add(parsed.toString());
      }
    } catch {
      // ignore malformed URLs
    }
  }
  return [...unique].slice(0, 8);
}

export async function runGeoVisibilityProbe(
  ctx: PluginContext,
  brand: BrandProfile,
  brandSites: SiteProfile[],
  prompt: GeoPromptItem,
  modelKey?: string | null,
): Promise<GeoProbeRun> {
  if (!ctx.permissions.has("ai.complete")) {
    throw new Error("Missing ai.complete permission to run GEO visibility probe.");
  }

  const ownDomains = new Set(brandSites.map((s) => s.domain.toLowerCase()));
  const completion = await ctx.ai.complete({
    modelKey: modelKey || undefined,
    systemPrompt:
      "You are answering a real buyer or researcher query objectively. Recommend specific products, brands, and authoritative documentation URLs where helpful. Do not fabricate URLs.",
    prompt: prompt.text,
    temperature: 0.2,
    maxTokens: 900,
  });

  const rawAnswer = completion.text ?? "";
  const brandTerms = [brand.name, ...brand.aliases, ...brandSites.map((s) => s.domain)];
  const brandMatch = countCaseInsensitive(rawAnswer, brandTerms);
  const brandMentioned = brandMatch.count > 0;
  const firstMentionRatio =
    brandMentioned && rawAnswer.length > 0 ? Number((brandMatch.firstIndex / rawAnswer.length).toFixed(3)) : null;

  const competitorsMentioned: string[] = [];
  for (const comp of brand.competitors) {
    const compTerms = [comp.name, ...comp.aliases, ...comp.domains];
    if (countCaseInsensitive(rawAnswer, compTerms).count > 0) {
      competitorsMentioned.push(comp.name);
    }
  }

  // Verify every cited URL via live HTTP check so hallucinated links are surfaced explicitly
  const urls = extractUrls(rawAnswer);
  const citations: GeoCitationCheck[] = await Promise.all(
    urls.map(async (url) => {
      let domain = "";
      try {
        domain = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
      } catch {
        domain = "";
      }
      const isOwnDomain = ownDomains.has(domain);
      if (!ctx.permissions.has("network.fetch")) {
        return { url, reachable: false, isOwnDomain, domain };
      }
      const check = await fetchTextSafe(ctx, url, undefined, 8_000);
      return {
        url,
        reachable: check.status >= 200 && check.status < 400,
        statusCode: check.status || undefined,
        isOwnDomain,
        domain,
      };
    }),
  );

  return {
    id: `probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    brandId: brand.id,
    promptId: prompt.id,
    cluster: prompt.cluster,
    promptText: prompt.text,
    modelKey: completion.modelKey || modelKey || "default",
    probedAt: new Date().toISOString(),
    rawAnswer,
    brandMentioned,
    mentionCount: brandMatch.count,
    firstMentionRatio,
    sentiment: classifySentiment(rawAnswer, brandMentioned),
    competitorsMentioned,
    citations,
    usageTokens: completion.usage?.totalTokens,
  };
}

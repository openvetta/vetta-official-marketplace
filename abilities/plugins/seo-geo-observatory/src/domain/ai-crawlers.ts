import type { CrawlerCategory } from "./observatory-types";

export interface KnownCrawlerSpec {
  token: string;
  vendor: string;
  category: CrawlerCategory;
  purpose: string;
  robotsEffective: boolean;
  robotsOnlyToken?: boolean;
  cloudflareDetectionIds?: number[];
  uaMatchPattern: string;
  note?: string;
}

export const KNOWN_CRAWLERS: readonly KnownCrawlerSpec[] = [
  {
    token: "Googlebot",
    vendor: "Google",
    category: "search",
    purpose: "Google Search indexing",
    robotsEffective: true,
    cloudflareDetectionIds: [120623194, 33554459],
    uaMatchPattern: "Googlebot",
  },
  {
    token: "Bingbot",
    vendor: "Microsoft Bing",
    category: "search",
    purpose: "Bing Search & Copilot grounding",
    robotsEffective: true,
    cloudflareDetectionIds: [117479730, 33554461],
    uaMatchPattern: "bingbot",
  },
  {
    token: "Baiduspider",
    vendor: "Baidu",
    category: "search",
    purpose: "Baidu Search & Baidu AI Search indexing",
    robotsEffective: true,
    uaMatchPattern: "Baiduspider",
  },
  {
    token: "Applebot",
    vendor: "Apple",
    category: "search",
    purpose: "Siri, Spotlight & Safari search",
    robotsEffective: true,
    cloudflareDetectionIds: [120424214, 33563845],
    uaMatchPattern: "Applebot",
  },
  {
    token: "OAI-SearchBot",
    vendor: "OpenAI",
    category: "ai-search",
    purpose: "ChatGPT Search indexing & citations",
    robotsEffective: true,
    cloudflareDetectionIds: [126255384, 33563986],
    uaMatchPattern: "OAI-SearchBot",
    note: "Blocking removes pages from ChatGPT Search answers.",
  },
  {
    token: "Claude-SearchBot",
    vendor: "Anthropic",
    category: "ai-search",
    purpose: "Claude Search indexing",
    robotsEffective: true,
    cloudflareDetectionIds: [33564301],
    uaMatchPattern: "Claude-SearchBot",
  },
  {
    token: "PerplexityBot",
    vendor: "Perplexity",
    category: "ai-search",
    purpose: "Perplexity answer search index (non-training)",
    robotsEffective: true,
    cloudflareDetectionIds: [33563889],
    uaMatchPattern: "PerplexityBot",
  },
  {
    token: "DuckAssistBot",
    vendor: "DuckDuckGo",
    category: "ai-search",
    purpose: "Duck.ai answer grounding",
    robotsEffective: true,
    cloudflareDetectionIds: [126666910, 33564037],
    uaMatchPattern: "DuckAssistBot",
  },
  {
    token: "ChatGPT-User",
    vendor: "OpenAI",
    category: "ai-agent",
    purpose: "User-triggered ChatGPT browsing",
    robotsEffective: false,
    cloudflareDetectionIds: [132995013, 33563857],
    uaMatchPattern: "ChatGPT-User",
  },
  {
    token: "Claude-User",
    vendor: "Anthropic",
    category: "ai-agent",
    purpose: "User-triggered Claude web fetch",
    robotsEffective: true,
    cloudflareDetectionIds: [33564303],
    uaMatchPattern: "Claude-User",
  },
  {
    token: "Perplexity-User",
    vendor: "Perplexity",
    category: "ai-agent",
    purpose: "User-triggered Perplexity fetch",
    robotsEffective: false,
    cloudflareDetectionIds: [33564371],
    uaMatchPattern: "Perplexity-User",
    note: "Generally ignores robots.txt; manage at WAF/edge if needed.",
  },
  {
    token: "MistralAI-User",
    vendor: "Mistral",
    category: "ai-agent",
    purpose: "User-triggered Le Chat browsing",
    robotsEffective: true,
    cloudflareDetectionIds: [128950951, 33564323],
    uaMatchPattern: "MistralAI-User",
  },
  {
    token: "GPTBot",
    vendor: "OpenAI",
    category: "ai-training",
    purpose: "Foundation model training",
    robotsEffective: true,
    cloudflareDetectionIds: [123815556, 33563875],
    uaMatchPattern: "GPTBot",
    note: "Blocking opts out of training without blocking ChatGPT Search.",
  },
  {
    token: "ClaudeBot",
    vendor: "Anthropic",
    category: "ai-training",
    purpose: "Claude model training",
    robotsEffective: true,
    cloudflareDetectionIds: [33563859],
    uaMatchPattern: "ClaudeBot",
  },
  {
    token: "Google-Extended",
    vendor: "Google",
    category: "ai-training",
    purpose: "Gemini / Vertex training & grounding token",
    robotsEffective: true,
    robotsOnlyToken: true,
    uaMatchPattern: "Google-Extended",
    note: "Robots.txt control token only; does not affect Google Search ranking.",
  },
  {
    token: "Applebot-Extended",
    vendor: "Apple",
    category: "ai-training",
    purpose: "Apple Intelligence training token",
    robotsEffective: true,
    robotsOnlyToken: true,
    uaMatchPattern: "Applebot-Extended",
  },
  {
    token: "Bytespider",
    vendor: "ByteDance",
    category: "ai-training",
    purpose: "ByteDance LLM training & crawl",
    robotsEffective: true,
    cloudflareDetectionIds: [33563853],
    uaMatchPattern: "Bytespider",
  },
  {
    token: "CCBot",
    vendor: "Common Crawl",
    category: "ai-training",
    purpose: "Open web crawl dataset used across LLMs",
    robotsEffective: true,
    cloudflareDetectionIds: [133621792, 33563855],
    uaMatchPattern: "CCBot",
  },
  {
    token: "meta-externalagent",
    vendor: "Meta",
    category: "ai-training",
    purpose: "Meta AI training & indexing",
    robotsEffective: true,
    cloudflareDetectionIds: [124581738, 33563982],
    uaMatchPattern: "meta-externalagent",
  },
  {
    token: "Amazonbot",
    vendor: "Amazon",
    category: "ai-training",
    purpose: "Alexa & Amazon AI crawl",
    robotsEffective: true,
    cloudflareDetectionIds: [118601807, 33563839],
    uaMatchPattern: "Amazonbot",
  },
];

export function classifyUserAgent(ua: string): { crawler: string; vendor: string; category: CrawlerCategory } | null {
  const lower = ua.toLowerCase();
  for (const spec of KNOWN_CRAWLERS) {
    if (spec.robotsOnlyToken) continue;
    if (lower.includes(spec.uaMatchPattern.toLowerCase())) {
      return { crawler: spec.token, vendor: spec.vendor, category: spec.category };
    }
  }
  return null;
}

export function getAllCloudflareDetectionIds(): number[] {
  const ids = new Set<number>();
  for (const spec of KNOWN_CRAWLERS) {
    for (const id of spec.cloudflareDetectionIds ?? []) {
      ids.add(id);
    }
  }
  return [...ids];
}

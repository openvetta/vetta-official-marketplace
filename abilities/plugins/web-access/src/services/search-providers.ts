import {
  parseBochaResults,
  parseBraveResults,
  parseExaMcpText,
  parseExaResults,
  parseSearxngResults,
  parseTavilyResults
} from "../domain/provider-responses";
import type { SearchHit, SearchOutcome, SearchProviderId, SearchRequest } from "../domain/search-types";
import { KEENABLE_SECRET_KEY, PROVIDER_SECRET_KEYS, type WebAccessSettings } from "../domain/settings";
import { deepseekSearch } from "./deepseek-client";
import { exaMcpSearch } from "./exa-mcp-client";
import { keenableSearch } from "./keenable-client";
import { expectOk, parseBody, type NetworkRequest } from "./network";
import { clearCooldown, cooldownReason, startCooldown } from "./provider-cooldown";

export interface SearchDependencies {
  call: NetworkRequest;
  settings: WebAccessSettings;
  secret(key: string): Promise<string | undefined>;
}

const PROVIDER_LABELS: Record<SearchProviderId, string> = {
  "exa-mcp": "Exa (free)",
  exa: "Exa",
  brave: "Brave Search",
  tavily: "Tavily",
  bocha: "Bocha",
  deepseek: "DeepSeek",
  keenable: "Keenable",
  searxng: "SearXNG"
};

export function providerLabel(provider: SearchProviderId): string {
  return PROVIDER_LABELS[provider];
}

async function requireKey(deps: SearchDependencies, provider: SearchProviderId): Promise<string> {
  const key = PROVIDER_SECRET_KEYS[provider];
  const value = key ? (await deps.secret(key))?.trim() : "";
  if (!key || !value) {
    throw new Error(
      `${providerLabel(provider)} needs an API key. Add it under Settings → More options → Web Access, or leave the provider on Automatic to use the free search.`
    );
  }
  return value;
}

async function searchExaMcp(deps: SearchDependencies, request: SearchRequest): Promise<{ hits: SearchHit[]; raw?: string }> {
  const objective = request.objective?.trim() || `Find current, authoritative pages that answer: ${request.query}`;
  const text = await exaMcpSearch(deps.call, request.query, request.count, objective);
  return { hits: parseExaMcpText(text), raw: text };
}

async function searchExa(deps: SearchDependencies, request: SearchRequest): Promise<SearchHit[]> {
  const key = await requireKey(deps, "exa");
  const response = await expectOk(
    deps.call,
    {
      url: "https://api.exa.ai/search",
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key },
      json: { query: request.query, numResults: request.count, type: "auto", contents: { text: { maxCharacters: 600 } } },
      responseType: "text",
      timeoutMs: 30_000
    },
    "Exa"
  );
  return parseExaResults(response.body ? parseBody(response.body) : undefined);
}

async function searchBrave(deps: SearchDependencies, request: SearchRequest): Promise<SearchHit[]> {
  const key = await requireKey(deps, "brave");
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", request.query);
  url.searchParams.set("count", String(request.count));
  const response = await expectOk(
    deps.call,
    {
      url: url.toString(),
      method: "GET",
      headers: { Accept: "application/json", "X-Subscription-Token": key },
      responseType: "text",
      timeoutMs: 25_000
    },
    "Brave Search"
  );
  return parseBraveResults(parseBody(response.body));
}

async function searchTavily(deps: SearchDependencies, request: SearchRequest): Promise<SearchHit[]> {
  const key = await requireKey(deps, "tavily");
  const response = await expectOk(
    deps.call,
    {
      url: "https://api.tavily.com/search",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      json: { query: request.query, max_results: request.count, search_depth: "basic", include_answer: false },
      responseType: "text",
      timeoutMs: 30_000
    },
    "Tavily"
  );
  return parseTavilyResults(parseBody(response.body));
}

async function searchBocha(deps: SearchDependencies, request: SearchRequest): Promise<SearchHit[]> {
  const key = await requireKey(deps, "bocha");
  const response = await expectOk(
    deps.call,
    {
      url: "https://api.bochaai.com/v1/web-search",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      json: { query: request.query, count: request.count, summary: true },
      responseType: "text",
      timeoutMs: 30_000
    },
    "Bocha"
  );
  return parseBochaResults(parseBody(response.body));
}

/** The key is optional: without one the request goes to Keenable's public, rate-limited route. */
async function searchKeenable(deps: SearchDependencies, request: SearchRequest): Promise<SearchHit[]> {
  const key = (await deps.secret(KEENABLE_SECRET_KEY))?.trim() || undefined;
  return keenableSearch(deps.call, key, request.query, request.count);
}

async function searchSearxng(deps: SearchDependencies, request: SearchRequest): Promise<SearchHit[]> {
  const base = deps.settings.searxngUrl.trim();
  if (!base) {
    throw new Error("SearXNG needs an instance address. Add it under Settings → More options → Web Access.");
  }
  const url = new URL(`${base.replace(/\/+$/u, "")}/search`);
  url.searchParams.set("q", request.query);
  url.searchParams.set("format", "json");
  const response = await expectOk(
    deps.call,
    { url: url.toString(), method: "GET", headers: { Accept: "application/json" }, responseType: "text", timeoutMs: 30_000 },
    "SearXNG"
  );
  const hits = parseSearxngResults(parseBody(response.body));
  if (hits.length === 0 && /<html/iu.test(response.body)) {
    throw new Error("This SearXNG instance does not return JSON. Enable its JSON API, or check the address.");
  }
  return hits;
}

async function runProvider(
  provider: SearchProviderId,
  deps: SearchDependencies,
  request: SearchRequest
): Promise<{ hits: SearchHit[]; raw?: string }> {
  switch (provider) {
    case "exa-mcp":
      return searchExaMcp(deps, request);
    case "exa":
      return { hits: await searchExa(deps, request) };
    case "brave":
      return { hits: await searchBrave(deps, request) };
    case "tavily":
      return { hits: await searchTavily(deps, request) };
    case "bocha":
      return { hits: await searchBocha(deps, request) };
    case "deepseek":
      return { hits: await deepseekSearch(deps.call, await requireKey(deps, "deepseek"), request.query, request.count) };
    case "keenable":
      return { hits: await searchKeenable(deps, request) };
    case "searxng":
      return { hits: await searchSearxng(deps, request) };
  }
}

/**
 * Auto order: the user's own instances and keys first, then the keyless endpoints.
 * Keenable logs queries, so without a key it comes after everything else.
 * A provider that answers with nothing is not an answer — the chain keeps going,
 * which is what makes a misconfigured key recoverable without user action.
 */
export async function resolveAutoOrder(deps: SearchDependencies): Promise<SearchProviderId[]> {
  const order: SearchProviderId[] = [];
  if (deps.settings.searxngUrl.trim()) order.push("searxng");
  for (const provider of ["exa", "tavily", "brave", "bocha", "deepseek"] as const) {
    const secretKey = PROVIDER_SECRET_KEYS[provider];
    if (secretKey && (await deps.secret(secretKey))?.trim()) order.push(provider);
  }
  const keenableKey = (await deps.secret(KEENABLE_SECRET_KEY))?.trim();
  order.push(...(keenableKey ? (["keenable", "exa-mcp"] as const) : (["exa-mcp", "keenable"] as const)));
  return order;
}

/** Stays under the tool's own 90 s timeout, so the last provider still gets its turn. */
const AUTO_BUDGET_MS = 80_000;

/** Caps every request of one attempt so that together they end by `deadline`. */
function withDeadline(call: NetworkRequest, deadline: number): NetworkRequest {
  return (request) =>
    call({ ...request, timeoutMs: Math.max(1_000, Math.min(request.timeoutMs ?? 30_000, deadline - Date.now())) });
}

async function credentialOf(deps: SearchDependencies, provider: SearchProviderId): Promise<string> {
  if (provider === "searxng") return deps.settings.searxngUrl.trim();
  const key = PROVIDER_SECRET_KEYS[provider];
  return key ? ((await deps.secret(key))?.trim() ?? "") : "";
}

/**
 * Walks the automatic order. Providers that failed recently go to the back rather
 * than out, so they are still tried when nothing else answers.
 */
async function searchAuto(deps: SearchDependencies, request: SearchRequest, ignoreCooldowns: boolean): Promise<SearchOutcome> {
  const candidates = await Promise.all(
    (await resolveAutoOrder(deps)).map(async (provider) => {
      const credential = await credentialOf(deps, provider);
      return { provider, credential, paused: ignoreCooldowns ? undefined : cooldownReason(provider, credential) };
    })
  );
  const order = [...candidates.filter((item) => !item.paused), ...candidates.filter((item) => item.paused)];
  const skipped: SearchOutcome["skipped"] = [];
  const deadline = Date.now() + AUTO_BUDGET_MS;

  for (const [index, { provider, credential }] of order.entries()) {
    const now = Date.now();
    const attemptDeadline = now + Math.floor((deadline - now) / (order.length - index));
    try {
      const { hits, raw } = await runProvider(provider, { ...deps, call: withDeadline(deps.call, attemptDeadline) }, request);
      clearCooldown(provider);
      if (hits.length > 0 || raw) {
        for (const later of order.slice(index + 1)) {
          if (later.paused) skipped.push({ provider: later.provider, reason: `paused after a recent failure: ${later.paused}` });
        }
        return {
          provider,
          query: request.query,
          results: hits.slice(0, request.count),
          skipped,
          raw: hits.length > 0 ? undefined : raw
        };
      }
      skipped.push({ provider, reason: "no results" });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      startCooldown(provider, credential, error, reason);
      skipped.push({ provider, reason });
    }
  }

  const detail = skipped.map((item) => `${providerLabel(item.provider)}: ${item.reason}`).join("; ");
  throw new Error(`No search provider could answer "${request.query}". ${detail}`);
}

export async function searchWeb(
  deps: SearchDependencies,
  request: SearchRequest,
  options: { ignoreCooldowns?: boolean } = {}
): Promise<SearchOutcome> {
  const query = request.query.trim();
  if (!query) throw new Error("A search query is required.");
  const count = Math.min(Math.max(1, Math.floor(request.count)), 10);
  const effective: SearchRequest = { ...request, query, count };

  const choice = deps.settings.searchProvider;
  if (choice === "auto") return searchAuto(deps, effective, options.ignoreCooldowns === true);

  const { hits, raw } = await runProvider(choice, deps, effective);
  clearCooldown(choice);
  if (hits.length === 0 && !raw) throw new Error(`${providerLabel(choice)} returned no results for "${query}".`);
  return { provider: choice, query, results: hits.slice(0, count), skipped: [], raw: hits.length > 0 ? undefined : raw };
}

/**
 * Used by the settings page so a bad key reports the provider's own words. It tries
 * the normal order even during a cooldown: the user may have just fixed the cause.
 */
export async function testSearch(deps: SearchDependencies, query: string): Promise<SearchOutcome> {
  return searchWeb(deps, { query, count: 3 }, { ignoreCooldowns: true });
}


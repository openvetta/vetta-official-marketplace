import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type WebAccessSettings } from "../domain/settings";
import type { NetworkCall, NetworkResult } from "../services/network";
import { resolveAutoOrder, searchWeb } from "../services/search-providers";

const settings: WebAccessSettings = { ...DEFAULT_SETTINGS };

function makeCall(handler: (call: NetworkCall) => NetworkResult | Promise<NetworkResult>) {
  const calls: NetworkCall[] = [];
  const call = async (request: NetworkCall) => {
    calls.push(request);
    return handler(request);
  };
  return { call, calls };
}

const ok = (body: string, headers: Record<string, string> = {}): NetworkResult => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers,
  body
});

function sse(payload: unknown): string {
  return `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
}

describe("search routing", () => {
  it("uses the free Exa endpoint when nothing is configured", async () => {
    const { call, calls } = makeCall((request) => {
      const body = request.json as { method: string };
      if (body.method === "initialize") {
        return ok(sse({ result: { serverInfo: { name: "exa" } } }), { "mcp-session-id": "session-1" });
      }
      return ok(
        sse({
          result: {
            content: [{ type: "text", text: "Title: Vetta\nURL: https://openvetta.com\nHighlights:\nOpen source agents." }]
          }
        })
      );
    });

    const outcome = await searchWeb({ call, settings, secret: async () => undefined }, { query: "vetta", count: 3 });

    expect(outcome.provider).toBe("exa-mcp");
    expect(outcome.results[0]).toMatchObject({ title: "Vetta", url: "https://openvetta.com" });
    expect(calls[0].url).toBe("https://mcp.exa.ai/mcp");
  });

  it("puts configured providers ahead of the free one", async () => {
    const order = await resolveAutoOrder({
      call: async () => ok(""),
      settings: { ...settings, searxngUrl: "https://search.example.com" },
      secret: async (key) => (key === "braveApiKey" ? "key" : undefined)
    });
    expect(order).toEqual(["searxng", "brave", "exa-mcp"]);
  });

  it("falls back when a keyed provider fails", async () => {
    const skipped: string[] = [];
    const { call } = makeCall((request) => {
      if (request.url.startsWith("https://api.search.brave.com")) {
        return { ok: false, status: 401, statusText: "Unauthorized", headers: {}, body: '{"message":"bad key"}' };
      }
      const body = request.json as { method: string };
      if (body.method === "initialize") {
        return ok(sse({ result: {} }), { "mcp-session-id": "s" });
      }
      return ok(sse({ result: { content: [{ type: "text", text: "Title: Fallback\nURL: https://fallback.example\nHighlights:\nok" }] } }));
    });

    const outcome = await searchWeb(
      { call, settings, secret: async (key) => (key === "braveApiKey" ? "key" : undefined) },
      { query: "q", count: 2 }
    );
    expect(outcome.provider).toBe("exa-mcp");
    skipped.push(...outcome.skipped.map((item) => item.provider));
    expect(skipped).toEqual(["brave"]);
  });

  it("explains a missing key instead of silently switching providers", async () => {
    const { call } = makeCall(() => ok(""));
    await expect(
      searchWeb({ call, settings: { ...settings, searchProvider: "brave" }, secret: async () => undefined }, { query: "q", count: 2 })
    ).rejects.toThrow(/Brave Search needs an API key/u);
  });

  it("searches DeepSeek with the saved key and returns its results", async () => {
    const { call, calls } = makeCall(() =>
      ok(
        JSON.stringify({
          results: [
            {
              title: "DeepSeek API Docs",
              url: "https://api-docs.deepseek.com/",
              snippet: "short",
              summary: "Search and fetch for agents.",
              date: null
            }
          ]
        })
      )
    );

    const outcome = await searchWeb(
      {
        call,
        settings: { ...settings, searchProvider: "deepseek" },
        secret: async (key) => (key === "deepseekApiKey" ? " ds-key " : undefined)
      },
      { query: "deepseek search", count: 4 }
    );

    expect(outcome.provider).toBe("deepseek");
    expect(outcome.results).toEqual([
      { title: "DeepSeek API Docs", url: "https://api-docs.deepseek.com/", snippet: "Search and fetch for agents.", published: undefined }
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.deepseek.com/v1/tools/search",
      method: "POST",
      headers: { Authorization: "Bearer ds-key" },
      json: { query: "deepseek search", count: 4 }
    });
  });

  it("adds DeepSeek to the automatic chain once its key is saved", async () => {
    const order = await resolveAutoOrder({
      call: async () => ok(""),
      settings,
      secret: async (key) => (key === "deepseekApiKey" || key === "bochaApiKey" ? "key" : undefined)
    });
    expect(order).toEqual(["bocha", "deepseek", "exa-mcp"]);
  });

  it("searches Keenable without a key through its public endpoint", async () => {
    const { call, calls } = makeCall(() =>
      ok(
        JSON.stringify({
          results: [
            { title: "Keenable docs", url: "https://docs.keenable.ai/", description: "", snippet: "Search API for agents." }
          ]
        })
      )
    );

    const outcome = await searchWeb(
      { call, settings: { ...settings, searchProvider: "keenable" }, secret: async () => undefined },
      { query: "keenable search", count: 4 }
    );

    expect(outcome.provider).toBe("keenable");
    expect(outcome.results).toEqual([{ title: "Keenable docs", url: "https://docs.keenable.ai/", snippet: "Search API for agents." }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.keenable.ai/v1/search/public",
      method: "POST",
      headers: { "X-Keenable-Title": "Vetta" },
      json: { query: "keenable search", max_results: 4 }
    });
    expect(calls[0].headers).not.toHaveProperty("X-API-Key");
  });

  it("sends a saved Keenable key to the keyed endpoint", async () => {
    const { call, calls } = makeCall(() => ok(JSON.stringify({ results: [] })));
    await expect(
      searchWeb(
        {
          call,
          settings: { ...settings, searchProvider: "keenable" },
          secret: async (key) => (key === "keenableApiKey" ? " kn-key " : undefined)
        },
        { query: "q", count: 2 }
      )
    ).rejects.toThrow(/Keenable returned no results/u);
    expect(calls[0]).toMatchObject({
      url: "https://api.keenable.ai/v1/search",
      headers: { "X-API-Key": "kn-key", "X-Keenable-Title": "Vetta" }
    });
  });

  it("tells a keyless Keenable user when to retry and that a key gives them their own quota", async () => {
    const limited = (body: string) =>
      makeCall(() => ({ ok: false, status: 429, statusText: "Too Many Requests", headers: { "retry-after": "840" }, body }));
    const search = (call: ReturnType<typeof limited>["call"]) =>
      searchWeb(
        { call, settings: { ...settings, searchProvider: "keenable" }, secret: async () => undefined },
        { query: "q", count: 2 }
      );

    const message = `Too many requests: ${"x".repeat(240)} Wait 840s, then retry.`;
    const explained = limited(JSON.stringify({ error: "Rate limit exceeded", type: "rate_limit_error", message }));
    await expect(search(explained.call)).rejects.toThrow(
      `Keenable returned HTTP 429 (rate limited). ${message} Add a free Keenable API key in Web Access settings to use your own quota.`
    );
    expect(explained.calls).toHaveLength(1);

    await expect(search(limited("").call)).rejects.toThrow(/HTTP 429 \(rate limited\)\. Retry after 840 seconds\. Add a free Keenable API key/u);
  });

  it("shows where to top up when a Keenable key is out of credits, without trying another provider", async () => {
    const message = "Your organization has no requests left. Top up at https://app.keenable.ai/console/billing.";
    const { call, calls } = makeCall(() => ({
      ok: false,
      status: 402,
      statusText: "Payment Required",
      headers: {},
      body: JSON.stringify({ error: "Insufficient credits", code: "insufficient_credits", message })
    }));
    await expect(
      searchWeb(
        { call, settings: { ...settings, searchProvider: "keenable" }, secret: async () => "kn-key" },
        { query: "q", count: 2 }
      )
    ).rejects.toThrow(`Keenable returned HTTP 402 (the account is out of quota). ${message}`);
    expect(calls).toHaveLength(1);
  });

  it("keeps Keenable out of the automatic chain even with a saved key", async () => {
    const order = await resolveAutoOrder({
      call: async () => ok(""),
      settings,
      secret: async (key) => (key === "keenableApiKey" ? "key" : undefined)
    });
    expect(order).toEqual(["exa-mcp"]);
  });

  it("reports every provider's reason when nothing answers", async () => {
    const { call } = makeCall((request) => {
      if ((request.json as { method?: string })?.method === "initialize") return ok(sse({ result: {} }), { "mcp-session-id": "s" });
      return { ok: false, status: 429, statusText: "Too Many Requests", headers: {}, body: "slow down" };
    });
    await expect(searchWeb({ call, settings, secret: async () => undefined }, { query: "q", count: 2 })).rejects.toThrow(
      /No search provider could answer/u
    );
  });
});

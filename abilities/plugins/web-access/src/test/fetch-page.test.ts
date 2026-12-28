import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type WebAccessSettings } from "../domain/settings";
import type { NetworkCall, NetworkResult } from "../services/network";
import { fetchPage, parseJinaOutput } from "../services/fetch-page";

const settings: WebAccessSettings = { ...DEFAULT_SETTINGS, maxChars: 4000 };

const ok = (body: string, headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" }): NetworkResult => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers,
  body
});

const ARTICLE = `<html><head><title>Report</title></head><body><article>
<h1>Report</h1>
<p>The number is 42 and it grew by eight percent this quarter, according to the filing published today. Analysts expected 39, so the result beat guidance, and the company kept its full-year outlook unchanged.</p>
<p>This paragraph exists so the extractor sees enough text to treat the page as an article rather than navigation. It repeats the important facts with enough words for the readability threshold, which otherwise falls back to the whole body and makes the test meaningless.</p>
</article></body></html>`;

function fake(handler: (call: NetworkCall) => NetworkResult) {
  const calls: NetworkCall[] = [];
  return {
    calls,
    call: async (request: NetworkCall) => {
      calls.push(request);
      return handler(request);
    }
  };
}

describe("page reading", () => {
  it("reads html directly and converts it to markdown", async () => {
    const { call, calls } = fake(() => ok(ARTICLE));
    const page = await fetchPage({ call, settings, secret: async () => undefined }, "https://example.com/report");
    expect(page.reader).toBe("direct");
    expect(page.title).toBe("Report");
    expect(page.content).toContain("The number is 42");
    expect(calls[0].headers?.["User-Agent"]).toContain("VettaWebAccess");
  });

  it("blocks loopback and private hosts unless the user allows them", async () => {
    const { call } = fake(() => ok("a plain text body", { "content-type": "text/plain" }));
    await expect(fetchPage({ call, settings, secret: async () => undefined }, "http://127.0.0.1:3000")).rejects.toThrow(
      /private network address|loopback/u
    );
    await expect(
      fetchPage({ call, settings: { ...settings, allowPrivateHosts: true }, secret: async () => undefined }, "http://127.0.0.1:3000")
    ).resolves.toMatchObject({ reader: "direct" });
  });

  it("falls back to the hosted reader when the page is a PDF", async () => {
    const { call, calls } = fake((request) => {
      if (request.url === "https://example.com/file.pdf") {
        return ok("%PDF-1.7 binary", { "content-type": "application/pdf" });
      }
      const body = request.json as { method: string };
      if (body.method === "initialize") {
        return { ok: true, status: 200, statusText: "OK", headers: { "mcp-session-id": "s" }, body: 'event: message\ndata: {"result":{}}\n\n' };
      }
      return ok(
        'event: message\ndata: {"result":{"content":[{"type":"text","text":"# Annual report\\n\\nText from the PDF."}]}}\n\n',
        { "content-type": "text/event-stream" }
      );
    });
    const page = await fetchPage({ call, settings, secret: async () => undefined }, "https://example.com/file.pdf");
    expect(page.reader).toBe("exa");
    expect(page.title).toBe("Annual report");
    expect(page.content).toContain("Text from the PDF");
    expect(calls.some((item) => item.url === "https://mcp.exa.ai/mcp")).toBe(true);
  });

  it("stays local when remote fallback is off", async () => {
    const { call, calls } = fake(() => ({ ok: false, status: 403, statusText: "Forbidden", headers: {}, body: "blocked" }));
    await expect(
      fetchPage(
        { call, settings: { ...settings, remoteFallback: false }, secret: async () => undefined },
        "https://example.com/blocked"
      )
    ).rejects.toThrow(/Could not read/u);
    expect(calls).toHaveLength(1);
  });

  it("returns plain text when asked", async () => {
    const { call } = fake(() => ok(ARTICLE));
    const page = await fetchPage({ call, settings, secret: async () => undefined }, "https://example.com/report", {
      format: "text"
    });
    expect(page.content).toContain("The number is 42");
    expect(page.content).not.toContain("#");
  });

  it("splits Jina's header from the content", () => {
    const parsed = parseJinaOutput("Title: Example\nURL Source: https://example.com\n\nMarkdown Content:\n# Hi\n\nBody");
    expect(parsed.title).toBe("Example");
    expect(parsed.content).toBe("# Hi\n\nBody");
  });
});

describe("reading through DeepSeek", () => {
  const deepseekSettings: WebAccessSettings = { ...settings, fetchMode: "deepseek" };
  const withKey = async (key: string) => (key === "deepseekApiKey" ? "ds-key" : undefined);

  it("sends the URL to DeepSeek only, without a direct request", async () => {
    const { call, calls } = fake(() =>
      ok(JSON.stringify({ title: "Annual report", content: "# Annual report\n\nRevenue grew 8%." }), {
        "content-type": "application/json"
      })
    );

    const page = await fetchPage({ call, settings: deepseekSettings, secret: withKey }, "https://example.com/report");

    expect(page).toMatchObject({ reader: "deepseek", title: "Annual report", truncated: false });
    expect(page.content).toContain("Revenue grew 8%");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.deepseek.com/v1/tools/fetch",
      method: "POST",
      headers: { Authorization: "Bearer ds-key" },
      json: { url: "https://example.com/report" }
    });
  });

  it("asks for a key before sending anything", async () => {
    const { call, calls } = fake(() => ok(""));
    await expect(
      fetchPage({ call, settings: deepseekSettings, secret: async () => undefined }, "https://example.com/report")
    ).rejects.toThrow(/DeepSeek needs an API key/u);
    expect(calls).toHaveLength(0);
  });

  it("reports DeepSeek's reason when it has no content for the page", async () => {
    const { call } = fake(() => ({
      ok: false,
      status: 404,
      statusText: "Not Found",
      headers: {},
      body: '{"error":{"message":"no markdown content"}}'
    }));
    await expect(
      fetchPage({ call, settings: deepseekSettings, secret: withKey }, "https://example.com/empty")
    ).rejects.toThrow(/Could not read .*DeepSeek: DeepSeek returned HTTP 404/u);
  });

  it("never sends a private address to DeepSeek", async () => {
    const { call, calls } = fake(() => ok(""));
    await expect(fetchPage({ call, settings: deepseekSettings, secret: withKey }, "http://192.168.1.10/admin")).rejects.toThrow(
      /private network address|Reading local or intranet addresses is disabled/u
    );
    expect(calls).toHaveLength(0);
  });

  it("is not used by automatic reading even when the key is saved", async () => {
    const { call, calls } = fake(() => ({ ok: false, status: 403, statusText: "Forbidden", headers: {}, body: "blocked" }));
    await expect(
      fetchPage({ call, settings: { ...settings, remoteFallback: false }, secret: withKey }, "https://example.com/blocked")
    ).rejects.toThrow(/remote fallback is turned off/u);
    expect(calls.some((request) => request.url.startsWith("https://api.deepseek.com"))).toBe(false);
  });
});

describe("reading through Keenable", () => {
  const keenableSettings: WebAccessSettings = { ...settings, fetchMode: "keenable" };
  const json = (payload: unknown) => ok(JSON.stringify(payload), { "content-type": "application/json" });

  it("sends the URL to Keenable's public reader without a key and without a direct request", async () => {
    const { call, calls } = fake(() =>
      json({ results: [{ url: "https://example.com/report", title: "Annual report", content: "# Annual report\n\nRevenue grew 8%." }] })
    );

    const page = await fetchPage({ call, settings: keenableSettings, secret: async () => undefined }, "https://example.com/report");

    expect(page).toMatchObject({ reader: "keenable", title: "Annual report", truncated: false });
    expect(page.content).toContain("Revenue grew 8%");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.keenable.ai/v1/fetch/public",
      method: "POST",
      headers: { "X-Keenable-Title": "Vetta" },
      json: { urls: ["https://example.com/report"] }
    });
    expect(calls[0].headers).not.toHaveProperty("X-API-Key");
  });

  it("uses the keyed reader when a key is saved", async () => {
    const { call, calls } = fake(() => json({ results: [{ title: "Doc", content: "Body text" }] }));
    await fetchPage(
      { call, settings: keenableSettings, secret: async (key) => (key === "keenableApiKey" ? "kn-key" : undefined) },
      "https://example.com/doc"
    );
    expect(calls[0]).toMatchObject({ url: "https://api.keenable.ai/v1/fetch", headers: { "X-API-Key": "kn-key" } });
  });

  it("reports Keenable's reason when it could not read the page", async () => {
    const { call } = fake(() =>
      json({ results: [{ url: "https://example.com/gone", status: "failed", error: { status: 502, message: "The target page could not be reached." } }] })
    );
    await expect(
      fetchPage({ call, settings: keenableSettings, secret: async () => undefined }, "https://example.com/gone")
    ).rejects.toThrow(/Keenable: Keenable could not read the page: The target page could not be reached\./u);
  });

  it("never sends a private address to Keenable", async () => {
    const { call, calls } = fake(() => ok(""));
    await expect(
      fetchPage({ call, settings: keenableSettings, secret: async () => undefined }, "http://192.168.1.10/admin")
    ).rejects.toThrow(/private network address|Reading local or intranet addresses is disabled/u);
    expect(calls).toHaveLength(0);
  });

  it("is not used by automatic reading even when the key is saved", async () => {
    const { call, calls } = fake(() => ({ ok: false, status: 403, statusText: "Forbidden", headers: {}, body: "blocked" }));
    await expect(
      fetchPage(
        { call, settings: { ...settings, remoteFallback: false }, secret: async (key) => (key === "keenableApiKey" ? "kn-key" : undefined) },
        "https://example.com/blocked"
      )
    ).rejects.toThrow(/remote fallback is turned off/u);
    expect(calls.some((request) => request.url.startsWith("https://api.keenable.ai"))).toBe(false);
  });
});

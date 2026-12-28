import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@vetta-org/plugin-sdk";
import { evaluateObservatoryHealth } from "../domain/observatory-health";
import { pushBaiduNormalUrls } from "../services/baidu-provider";
import { pushIndexNowBatch } from "../services/bing-indexnow-provider";
import { fetchCloudflareCrawlerRadar } from "../services/cloudflare-provider";
import { assertPublicHttpUrl } from "../services/safe-http-client";

function createMockCtx(overrides?: Partial<PluginContext>): PluginContext {
  return {
    plugin: { id: "seo-geo-observatory", version: "0.1.0" },
    permissions: {
      has: () => true,
      require: () => undefined,
    },
    network: {
      request: vi.fn(),
    },
    command: {
      run: vi.fn(),
      spawn: vi.fn(),
      appIcon: vi.fn(),
    },
    ui: {
      notify: vi.fn(),
    },
    i18n: {
      locale: "en",
      t: (k: string) => k,
      onChange: () => ({ dispose: () => undefined }),
    },
    ...overrides,
  } as unknown as PluginContext;
}

describe("Provider adapters, SSRF safety, and health alerts", () => {
  it("blocks private and loopback hosts for SSRF protection", () => {
    expect(() => assertPublicHttpUrl("http://127.0.0.1:8080/admin")).toThrow(/SSRF/i);
    expect(() => assertPublicHttpUrl("http://localhost:3000")).toThrow(/SSRF/i);
    expect(() => assertPublicHttpUrl("http://169.254.169.254/latest/meta-data")).toThrow(/SSRF/i);
    expect(() => assertPublicHttpUrl("https://example.com/blog")).not.toThrow();
  });

  it("parses Cloudflare GraphQL Search & AI bot groups and computes error rate", async () => {
    const ctx = createMockCtx({
      network: {
        request: vi.fn(async (req) => {
          if (req.url.endsWith("/graphql")) {
            return {
              ok: true,
              status: 200,
              statusText: "OK",
              headers: {},
              body: {
                data: {
                  viewer: {
                    zones: [
                      {
                        bots: [
                          {
                            count: 100,
                            sum: { edgeResponseBytes: 500000 },
                            dimensions: {
                              userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1)",
                              edgeResponseStatus: 200,
                              cacheStatus: "hit",
                              clientRequestPath: "/pricing",
                            },
                          },
                          {
                            count: 25,
                            sum: { edgeResponseBytes: 120000 },
                            dimensions: {
                              userAgent: "OAI-SearchBot/1.0",
                              edgeResponseStatus: 404,
                              cacheStatus: "miss",
                              clientRequestPath: "/old-docs",
                            },
                          },
                          {
                            count: 60,
                            sum: { edgeResponseBytes: 300000 },
                            dimensions: {
                              userAgent: "GPTBot/1.2",
                              edgeResponseStatus: 200,
                              cacheStatus: "hit",
                              clientRequestPath: "/blog",
                            },
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            };
          }
          return {
            ok: true,
            status: 200,
            statusText: "OK",
            headers: {},
            body: { success: true, result: { status: 200, sitemaps: ["https://acme.dev/sitemap.xml"], userAgents: { "*": {} } } },
          };
        }) as unknown as PluginContext["network"]["request"],
      },
    });

    const slice = await fetchCloudflareCrawlerRadar(ctx, { zoneId: "zone-123" }, "cf-token", 168);
    expect(slice.error).toBeUndefined();
    expect(slice.searchBotRequests).toBe(100);
    expect(slice.aiSearchBotRequests).toBe(25);
    expect(slice.aiTrainingBotRequests).toBe(60);
    expect(slice.errorRate).toBeGreaterThan(0.1);
    expect(slice.managedRobots?.sitemaps).toContain("https://acme.dev/sitemap.xml");

    const health = evaluateObservatoryHealth({
      siteId: "site-1",
      snapshot: { cloudflare: slice },
    });
    expect(health.alerts.some((a) => a.kind === "4xx-5xx-spike")).toBe(true);
  });

  it("submits IndexNow and Baidu Normal Push and extracts remaining quota", async () => {
    const ctx = createMockCtx({
      network: {
        request: vi.fn(async () => ({
          ok: true,
          status: 200,
          statusText: "OK",
          headers: {},
          body: "",
        })) as unknown as PluginContext["network"]["request"],
      },
      command: {
        run: vi.fn(async () => ({
          exitCode: 0,
          stdout: '{"success":2,"remain":98,"not_same_site":[],"not_valid":[]}\n__HTTP_STATUS__:200',
          stderr: "",
        })),
        spawn: vi.fn(),
        appIcon: vi.fn(),
      },
    });

    const idxRes = await pushIndexNowBatch(ctx, "site-1", "https://acme.dev", "mykey12345", ["https://acme.dev/a"]);
    expect(idxRes.status).toBe("ok");
    expect(idxRes.successCount).toBe(1);

    const baiduRes = await pushBaiduNormalUrls(ctx, "site-1", "https://acme.dev", "tok123", [
      "https://acme.dev/a",
      "https://acme.dev/b",
    ]);
    expect(baiduRes.status).toBe("ok");
    expect(baiduRes.successCount).toBe(2);
    expect(baiduRes.remainQuota).toBe(98);
  });
});

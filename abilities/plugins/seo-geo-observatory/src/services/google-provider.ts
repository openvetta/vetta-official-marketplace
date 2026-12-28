import type { PluginContext, PluginNetworkRequest, PluginNetworkResponse } from "@vetta-org/plugin-sdk";
import type {
  GoogleConnectionConfig,
  GoogleObservatorySlice,
  GoogleSearchRow,
  GoogleSitemapInfo,
  GoogleUrlInspectionRecord,
  PerformanceObservatorySlice,
} from "../domain/observatory-types";
import { getGoogleOAuthAccessToken } from "./oauth-connections";
import { safeNetworkRequest } from "./safe-http-client";

interface ServiceAccountJson {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function mintServiceAccountAccessToken(
  ctx: PluginContext,
  saRawJson: string,
  scope = "https://www.googleapis.com/auth/webmasters",
): Promise<string> {
  const sa = JSON.parse(saRawJson) as ServiceAccountJson;
  if (!sa.client_email || !sa.private_key) {
    throw new Error("Invalid Google Service Account JSON: missing client_email or private_key.");
  }

  const now = Math.floor(Date.now() / 1000);
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope,
      aud: tokenUri,
      iat: now,
      exp: now + 3600,
    }),
  );

  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await safeNetworkRequest<{ access_token?: string; error_description?: string; error?: string }>(ctx, {
    url: tokenUri,
    method: "POST",
    body: {
      type: "json",
      value: {
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      },
    },
    responseType: "json",
  });

  if (!tokenRes.ok || !tokenRes.body?.access_token) {
    throw new Error(
      `Google token exchange failed (${tokenRes.status}): ${tokenRes.body?.error_description ?? tokenRes.body?.error ?? "unknown error"}`,
    );
  }
  return tokenRes.body.access_token;
}

export async function resolveGoogleAccessToken(
  ctx: PluginContext,
  config: GoogleConnectionConfig,
  secrets: { serviceAccountJson?: string; oauthAccessToken?: string },
  options?: { forceRefresh?: boolean },
): Promise<string> {
  if (config.authMode === "oauth") {
    const token = await getGoogleOAuthAccessToken(ctx, options);
    if (!token) {
      throw new Error(
        "Google account is not connected. Open Connections, choose Google account (OAuth) and click Connect with Google.",
      );
    }
    return token;
  }

  if (config.authMode === "oauth-token") {
    if (!secrets.oauthAccessToken) {
      throw new Error("Google OAuth access token is not configured.");
    }
    return secrets.oauthAccessToken;
  }

  if (config.authMode === "gcloud-adc") {
    if (!ctx.permissions.has("agent.command.run")) {
      throw new Error("agent.command.run permission is required to read gcloud ADC token.");
    }
    const res = await ctx.command.run("gcloud", ["auth", "application-default", "print-access-token"], {
      timeoutMs: 12_000,
    });
    if (res.exitCode !== 0 || !res.stdout.trim()) {
      throw new Error(`gcloud ADC failed: ${res.stderr.trim() || "not logged in"}`);
    }
    return res.stdout.trim();
  }

  if (!secrets.serviceAccountJson) {
    throw new Error("Google Service Account JSON is not configured.");
  }
  return mintServiceAccountAccessToken(ctx, secrets.serviceAccountJson);
}

/**
 * Authorized Google request helper: resolves the token once, and on 401 retries once with a
 * host-forced refresh when the site uses the OAuth connection.
 */
async function googleAuthedRequest<T>(
  ctx: PluginContext,
  config: GoogleConnectionConfig,
  secrets: { serviceAccountJson?: string; oauthAccessToken?: string },
  build: (headers: Record<string, string>) => PluginNetworkRequest,
  tokenState: { token: string | null },
): Promise<PluginNetworkResponse<T>> {
  if (!tokenState.token) {
    tokenState.token = await resolveGoogleAccessToken(ctx, config, secrets);
  }
  let res = await safeNetworkRequest<T>(ctx, build({ Authorization: `Bearer ${tokenState.token}` }));
  if (res.status === 401 && config.authMode === "oauth") {
    const refreshed = await resolveGoogleAccessToken(ctx, config, secrets, { forceRefresh: true });
    if (refreshed) {
      tokenState.token = refreshed;
      res = await safeNetworkRequest<T>(ctx, build({ Authorization: `Bearer ${refreshed}` }));
    }
  }
  return res;
}

function isoDateDaysAgo(days: number): string {
  const date = new Date(Date.now() - days * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export async function fetchGoogleSearchConsoleSlice(
  ctx: PluginContext,
  config: GoogleConnectionConfig,
  secrets: { serviceAccountJson?: string; oauthAccessToken?: string },
  rangeDays = 28,
): Promise<GoogleObservatorySlice> {
  const fetchedAt = new Date().toISOString();
  try {
    const tokenState: { token: string | null } = { token: null };
    const encodedSite = encodeURIComponent(config.siteUrl);
    const startDate = isoDateDaysAgo(rangeDays + 2);
    const endDate = isoDateDaysAgo(2); // GSC typical 2-day data lag

    const queryAnalytics = async (dimensions: string[], rowLimit: number) => {
      const res = await googleAuthedRequest<{ rows?: GoogleSearchRow[]; error?: { message?: string } }>(
        ctx,
        config,
        secrets,
        (headers) => ({
          url: `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`,
          method: "POST",
          headers,
          body: {
            type: "json",
            value: { startDate, endDate, dimensions, rowLimit },
          },
          responseType: "json",
        }),
        tokenState,
      );
      if (!res.ok) {
        throw new Error(`GSC analytics HTTP ${res.status}: ${res.body?.error?.message ?? res.statusText}`);
      }
      return res.body?.rows ?? [];
    };

    const [byDateRows, queryRows, pageRows, sitemapsRes] = await Promise.all([
      queryAnalytics(["date"], 90),
      queryAnalytics(["query"], 25),
      queryAnalytics(["page"], 25),
      googleAuthedRequest<{ sitemap?: Array<Record<string, unknown>> }>(
        ctx,
        config,
        secrets,
        (headers) => ({
          url: `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/sitemaps`,
          method: "GET",
          headers,
          responseType: "json",
        }),
        tokenState,
      ),
    ]);

    const byDate = byDateRows.map((row) => ({
      date: row.keys[0] ?? "",
      clicks: row.clicks ?? 0,
      impressions: row.impressions ?? 0,
      ctr: row.ctr ?? 0,
      position: row.position ?? 0,
    }));

    const totalClicks = byDate.reduce((s, r) => s + r.clicks, 0);
    const totalImpressions = byDate.reduce((s, r) => s + r.impressions, 0);
    const weightedPos =
      totalImpressions > 0
        ? byDate.reduce((s, r) => s + r.position * r.impressions, 0) / totalImpressions
        : 0;

    const sitemaps: GoogleSitemapInfo[] = (sitemapsRes.body?.sitemap ?? []).map((item) => {
      const contents = Array.isArray(item.contents) ? (item.contents as Array<{ submitted?: string | number }>) : [];
      const submittedUrls = contents.reduce((sum, c) => sum + Number(c.submitted ?? 0), 0);
      return {
        path: String(item.path ?? ""),
        lastSubmitted: typeof item.lastSubmitted === "string" ? item.lastSubmitted : undefined,
        lastDownloaded: typeof item.lastDownloaded === "string" ? item.lastDownloaded : undefined,
        errors: Number(item.errors ?? 0),
        warnings: Number(item.warnings ?? 0),
        isSitemapsIndex: Boolean(item.isSitemapsIndex),
        submittedUrls,
      };
    });

    return {
      fetchedAt,
      rangeDays,
      totals: {
        clicks: totalClicks,
        impressions: totalImpressions,
        ctr: totalImpressions > 0 ? totalClicks / totalImpressions : 0,
        position: Number(weightedPos.toFixed(1)),
      },
      byDate,
      topQueries: queryRows,
      topPages: pageRows,
      sitemaps,
      inspectedUrls: [],
    };
  } catch (error) {
    return {
      fetchedAt,
      rangeDays,
      totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
      byDate: [],
      topQueries: [],
      topPages: [],
      sitemaps: [],
      inspectedUrls: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function inspectGoogleUrl(
  ctx: PluginContext,
  config: GoogleConnectionConfig,
  secrets: { serviceAccountJson?: string; oauthAccessToken?: string },
  inspectionUrl: string,
): Promise<GoogleUrlInspectionRecord> {
  const tokenState: { token: string | null } = { token: null };
  const res = await googleAuthedRequest<{
    inspectionResult?: {
      indexStatusResult?: Record<string, unknown>;
    };
    error?: { message?: string };
  }>(
    ctx,
    config,
    secrets,
    (headers) => ({
      url: "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
      method: "POST",
      headers,
      body: {
        type: "json",
        value: {
          inspectionUrl,
          siteUrl: config.siteUrl,
        },
      },
      responseType: "json",
    }),
    tokenState,
  );

  if (!res.ok) {
    throw new Error(`GSC URL Inspection failed (${res.status}): ${res.body?.error?.message ?? res.statusText}`);
  }

  const idx = res.body?.inspectionResult?.indexStatusResult ?? {};
  return {
    url: inspectionUrl,
    verdict: String(idx.verdict ?? "VERDICT_UNSPECIFIED"),
    coverageState: String(idx.coverageState ?? "Unknown"),
    robotsTxtState: String(idx.robotsTxtState ?? "UNKNOWN"),
    indexingState: String(idx.indexingState ?? "UNKNOWN"),
    pageFetchState: String(idx.pageFetchState ?? "UNKNOWN"),
    lastCrawlTime: typeof idx.lastCrawlTime === "string" ? idx.lastCrawlTime : undefined,
    googleCanonical: typeof idx.googleCanonical === "string" ? idx.googleCanonical : undefined,
    userCanonical: typeof idx.userCanonical === "string" ? idx.userCanonical : undefined,
    crawledAs: typeof idx.crawledAs === "string" ? idx.crawledAs : undefined,
    inspectedAt: new Date().toISOString(),
  };
}

export async function submitGoogleSitemap(
  ctx: PluginContext,
  config: GoogleConnectionConfig,
  secrets: { serviceAccountJson?: string; oauthAccessToken?: string },
  sitemapUrl: string,
): Promise<{ ok: boolean; status: number; message: string }> {
  const tokenState: { token: string | null } = { token: null };
  const res = await googleAuthedRequest<{ error?: { message?: string } }>(
    ctx,
    config,
    secrets,
    (headers) => ({
      url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(config.siteUrl)}/sitemaps/${encodeURIComponent(sitemapUrl)}`,
      method: "PUT",
      headers,
      responseType: "json",
    }),
    tokenState,
  );
  return {
    ok: res.ok,
    status: res.status,
    message: res.ok ? `Submitted sitemap ${sitemapUrl}` : res.body?.error?.message ?? `HTTP ${res.status}`,
  };
}

function rateCwv(metric: "lcp" | "inp" | "cls", value?: number): "good" | "needs-improvement" | "poor" | undefined {
  if (typeof value !== "number") return undefined;
  if (metric === "lcp") return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
  if (metric === "inp") return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
  return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
}

export async function fetchPerformanceSlice(
  ctx: PluginContext,
  targetUrl: string,
  options?: { psiApiKey?: string; strategy?: "mobile" | "desktop" },
): Promise<PerformanceObservatorySlice> {
  const fetchedAt = new Date().toISOString();
  const strategy = options?.strategy ?? "mobile";
  const keyParam = options?.psiApiKey ? `&key=${encodeURIComponent(options.psiApiKey)}` : "";

  try {
    const psiUrl =
      `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(targetUrl)}` +
      `&strategy=${strategy}&category=performance&category=seo&category=accessibility&category=best-practices${keyParam}`;

    const origin = new URL(targetUrl).origin;
    const [psiRes, cruxRes] = await Promise.all([
      safeNetworkRequest<{
        lighthouseResult?: {
          categories?: Record<string, { score?: number }>;
          audits?: Record<string, { numericValue?: number }>;
        };
        error?: { message?: string };
      }>(ctx, { url: psiUrl, method: "GET", responseType: "json", timeoutMs: 45_000 }),
      options?.psiApiKey
        ? safeNetworkRequest<{
            record?: {
              metrics?: Record<string, { percentiles?: { p75?: number | string } }>;
            };
          }>(ctx, {
            url: `https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(options.psiApiKey)}`,
            method: "POST",
            body: {
              type: "json",
              value: {
                origin,
                formFactor: strategy === "mobile" ? "PHONE" : "DESKTOP",
              },
            },
            responseType: "json",
            timeoutMs: 15_000,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const cats = psiRes.body?.lighthouseResult?.categories;
    const audits = psiRes.body?.lighthouseResult?.audits;
    const lighthouse =
      psiRes.ok && cats
        ? {
            performance: Math.round((cats.performance?.score ?? 0) * 100),
            seo: Math.round((cats.seo?.score ?? 0) * 100),
            accessibility: Math.round((cats.accessibility?.score ?? 0) * 100),
            bestPractices: Math.round((cats["best-practices"]?.score ?? 0) * 100),
            lcpMs: audits?.["largest-contentful-paint"]?.numericValue,
            cls: audits?.["cumulative-layout-shift"]?.numericValue,
            tbtMs: audits?.["total-blocking-time"]?.numericValue,
            fcpMs: audits?.["first-contentful-paint"]?.numericValue,
            source: "psi-api" as const,
          }
        : undefined;

    const metrics = cruxRes?.ok ? cruxRes.body?.record?.metrics : undefined;
    const lcpP75Ms = metrics?.largest_contentful_paint?.percentiles?.p75
      ? Number(metrics.largest_contentful_paint.percentiles.p75)
      : undefined;
    const inpP75Ms = metrics?.interaction_to_next_paint?.percentiles?.p75
      ? Number(metrics.interaction_to_next_paint.percentiles.p75)
      : undefined;
    const clsP75 = metrics?.cumulative_layout_shift?.percentiles?.p75
      ? Number(metrics.cumulative_layout_shift.percentiles.p75)
      : undefined;
    const ttfbP75Ms = metrics?.experimental_time_to_first_byte?.percentiles?.p75
      ? Number(metrics.experimental_time_to_first_byte.percentiles.p75)
      : undefined;

    const crux =
      lcpP75Ms !== undefined || inpP75Ms !== undefined || clsP75 !== undefined
        ? {
            scope: "origin" as const,
            lcpP75Ms,
            inpP75Ms,
            clsP75,
            ttfbP75Ms,
            lcpRating: rateCwv("lcp", lcpP75Ms),
            inpRating: rateCwv("inp", inpP75Ms),
            clsRating: rateCwv("cls", clsP75),
          }
        : undefined;

    return {
      fetchedAt,
      targetUrl,
      strategy,
      lighthouse,
      crux,
      error: !psiRes.ok ? psiRes.body?.error?.message ?? `PSI HTTP ${psiRes.status}` : undefined,
    };
  } catch (error) {
    return {
      fetchedAt,
      targetUrl,
      strategy,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

import type { Disposable, PluginContext } from "@vetta-org/plugin-sdk";
import type { ObservatoryStore } from "../domain/observatory-store";
import { verifyIndexNowKeyFile } from "../services/bing-indexnow-provider";
import { discoverCloudflareZones } from "../services/cloudflare-provider";
import { authorizeGoogleOAuth, disconnectGoogleOAuth, getGoogleOAuthStatus } from "../services/oauth-connections";
import { refreshSiteObservatory } from "../services/observatory-orchestrator";

interface ConfigureConnectionsInput {
  action:
    | "get_status"
    | "configure_google"
    | "connect_google_oauth"
    | "disconnect_google_oauth"
    | "configure_bing"
    | "configure_baidu"
    | "configure_cloudflare"
    | "clear_provider"
    | "test_connections";
  siteIdOrUrl?: string;
  provider?: "google" | "bing" | "baidu" | "cloudflare";
  // Google
  googleSiteUrl?: string;
  googleAuthMode?: "service-account" | "oauth-token" | "gcloud-adc" | "oauth";
  googleOAuthClientId?: string;
  googleOAuthClientSecret?: string;
  googleServiceAccountJson?: string;
  googleOAuthToken?: string;
  googlePsiApiKey?: string;
  // Bing & IndexNow
  bingSiteUrl?: string;
  bingApiKey?: string;
  indexNowKey?: string;
  indexNowKeyLocation?: string;
  generateIndexNowKey?: boolean;
  // Baidu
  baiduSite?: string;
  baiduPushToken?: string;
  baiduFastCrawlEligible?: boolean;
  // Cloudflare
  cloudflareApiToken?: string;
  cloudflareZoneId?: string;
  cloudflareAccountId?: string;
  cloudflareHasBotManagement?: boolean;
  // Verification
  testAfterSave?: boolean;
}

function generateRandomIndexNowKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function registerConfigureConnectionsTool(ctx: PluginContext, store: ObservatoryStore): Disposable {
  return ctx.agent.registerTool<ConfigureConnectionsInput>({
    id: "seo-configure-connections",
    name: "seo_configure_connections",
    label: "Configure Search & Cloudflare Connections",
    description:
      "Read redacted connection status, configure or clear Google Search Console / PSI, Bing Webmaster / IndexNow, Baidu Normal Push, and Cloudflare credentials (stored encrypted in Vetta Secrets), and test live connectivity. Supports auto-discovering Cloudflare Zone ID from an API Token and auto-generating IndexNow keys.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "get_status",
            "configure_google",
            "connect_google_oauth",
            "disconnect_google_oauth",
            "configure_bing",
            "configure_baidu",
            "configure_cloudflare",
            "clear_provider",
            "test_connections",
          ],
          description: "Connection configuration action.",
        },
        siteIdOrUrl: { type: "string", description: "Target site ID, domain, or URL. Defaults to active site." },
        provider: {
          type: "string",
          enum: ["google", "bing", "baidu", "cloudflare"],
          description: "Provider to clear when action='clear_provider'.",
        },
        googleSiteUrl: { type: "string", description: "GSC property URL (sc-domain:example.com or https://example.com/)." },
        googleAuthMode: { type: "string", enum: ["oauth", "service-account", "oauth-token", "gcloud-adc"] },
        googleOAuthClientId: { type: "string", description: "User's own Google OAuth client id (stored by the host via ctx.connections.setClient)." },
        googleOAuthClientSecret: { type: "string", description: "User's own Google OAuth client secret (stored encrypted by the host; never in plugin.json)." },
        googleServiceAccountJson: { type: "string", description: "Raw Google Service Account JSON (saved encrypted)." },
        googleOAuthToken: { type: "string", description: "Google OAuth access token (saved encrypted)." },
        googlePsiApiKey: { type: "string", description: "Optional Google PageSpeed Insights / CrUX API key." },
        bingSiteUrl: { type: "string", description: "Bing Webmaster verified site URL." },
        bingApiKey: { type: "string", description: "Bing Webmaster API key (saved encrypted)." },
        indexNowKey: { type: "string", description: "IndexNow 8–128 char alphanumeric key." },
        indexNowKeyLocation: { type: "string", description: "Optional custom URL of the IndexNow key .txt file." },
        generateIndexNowKey: { type: "boolean", description: "Set true to auto-generate a 32-char hex IndexNow key." },
        baiduSite: { type: "string", description: "Baidu verified site parameter (e.g. https://example.com)." },
        baiduPushToken: { type: "string", description: "Baidu Normal Push 16-char token (saved encrypted)." },
        baiduFastCrawlEligible: { type: "boolean", description: "Whether site has Baidu Fast Crawl VIP access." },
        cloudflareApiToken: { type: "string", description: "Cloudflare scoped API Token (saved encrypted; auto-discovers zoneId when omitted)." },
        cloudflareZoneId: { type: "string", description: "Cloudflare Zone ID (optional if apiToken can list zones)." },
        cloudflareAccountId: { type: "string", description: "Optional Cloudflare Account ID for dashboard deep links." },
        cloudflareHasBotManagement: { type: "boolean", description: "True if zone has Cloudflare Bot Management." },
        testAfterSave: { type: "boolean", description: "Set true to immediately refresh & test the newly saved connection." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    timeoutMs: 45_000,
    scope_use: ["conversation", "project"],
    handler: async ({ trigger: { input } }) => {
      await store.ensureLoaded();
      const site = store.findSiteByIdOrUrl(input.siteIdOrUrl);
      if (!site) {
        return { ok: false, error: "No matching site found. Add a site first with seo_manage_brands_sites(action='add_site')." };
      }

      if (input.action === "get_status") {
        const [hasGsa, hasGoauth, hasPsi, hasBing, hasBaidu, hasCf, oauthStatus] = await Promise.all([
          store.hasSecret(site.id, "google.serviceAccountJson"),
          store.hasSecret(site.id, "google.oauthAccessToken"),
          store.hasSecret(site.id, "google.psiApiKey"),
          store.hasSecret(site.id, "bing.apiKey"),
          store.hasSecret(site.id, "baidu.pushToken"),
          store.hasSecret(site.id, "cloudflare.apiToken"),
          getGoogleOAuthStatus(ctx),
        ]);
        return {
          ok: true,
          toolKind: "config",
          site: { id: site.id, name: site.name, domain: site.domain, primaryUrl: site.primaryUrl, repoPath: site.repoBinding?.rootPath ?? null },
          connections: {
            google: {
              configured: Boolean(
                site.connections.google?.siteUrl &&
                  (hasGsa ||
                    hasGoauth ||
                    site.connections.google?.authMode === "gcloud-adc" ||
                    (site.connections.google?.authMode === "oauth" && oauthStatus?.connected && !oauthStatus.needsReauth)),
              ),
              siteUrl: site.connections.google?.siteUrl ?? `sc-domain:${site.domain}`,
              authMode: site.connections.google?.authMode ?? "service-account",
              hasServiceAccount: hasGsa,
              hasOAuthToken: hasGoauth,
              hasPsiApiKey: hasPsi,
              oauth: oauthStatus
                ? {
                    configured: oauthStatus.configured,
                    connected: oauthStatus.connected,
                    needsReauth: oauthStatus.needsReauth,
                    account: oauthStatus.account,
                    scopes: oauthStatus.scopes,
                    expiresAt: oauthStatus.expiresAt,
                  }
                : "unsupported",
            },
            bing: {
              configured: Boolean(hasBing || site.connections.bing?.indexNowKey),
              siteUrl: site.connections.bing?.siteUrl ?? site.primaryUrl,
              hasApiKey: hasBing,
              indexNowKeyConfigured: Boolean(site.connections.bing?.indexNowKey),
            },
            baidu: {
              configured: hasBaidu,
              site: site.connections.baidu?.site ?? site.primaryUrl,
              hasPushToken: hasBaidu,
              fastCrawlEligible: Boolean(site.connections.baidu?.fastCrawlEligible),
            },
            cloudflare: {
              configured: Boolean(hasCf && site.connections.cloudflare?.zoneId),
              zoneId: site.connections.cloudflare?.zoneId ?? null,
              accountId: site.connections.cloudflare?.accountId ?? null,
              hasApiToken: hasCf,
              hasBotManagement: Boolean(site.connections.cloudflare?.hasBotManagement),
            },
          },
        };
      }

      if (input.action === "clear_provider") {
        if (!input.provider) return { ok: false, error: "provider is required for clear_provider." };
        await store.clearProviderConnection(site.id, input.provider);
        return { ok: true, toolKind: "config", action: input.action, clearedProvider: input.provider, siteId: site.id };
      }

      if (input.action === "connect_google_oauth") {
        try {
          const status = await authorizeGoogleOAuth(ctx, {
            clientId: input.googleOAuthClientId,
            clientSecret: input.googleOAuthClientSecret,
          });
          const siteUrl = input.googleSiteUrl?.trim() || site.connections.google?.siteUrl || `sc-domain:${site.domain}`;
          await store.updateSiteConnections(site.id, {
            ...site.connections,
            google: {
              siteUrl,
              kind: siteUrl.startsWith("sc-domain:") ? "domain" : "url-prefix",
              authMode: "oauth",
              hasServiceAccount: site.connections.google?.hasServiceAccount,
              hasOAuthToken: site.connections.google?.hasOAuthToken,
              hasPsiApiKey: site.connections.google?.hasPsiApiKey,
            },
          });
          let testResult: { ok: boolean; clicks: number; error?: string } | undefined;
          if (input.testAfterSave) {
            const fresh = store.findSiteByIdOrUrl(site.id)!;
            const snapshot = await refreshSiteObservatory(ctx, store, fresh, { includePerformance: false });
            if (snapshot.google) {
              testResult = { ok: !snapshot.google.error, clicks: snapshot.google.totals.clicks, error: snapshot.google.error };
            }
          }
          return {
            ok: true,
            toolKind: "config",
            action: input.action,
            siteId: site.id,
            account: status.account,
            connected: status.connected,
            scopes: status.scopes,
            testResult,
          };
        } catch (error) {
          return {
            ok: false,
            error: `Google OAuth authorization failed: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      }

      if (input.action === "disconnect_google_oauth") {
        await disconnectGoogleOAuth(ctx);
        return { ok: true, toolKind: "config", action: input.action, siteId: site.id, connected: false };
      }

      if (input.action === "configure_google") {
        if (input.googleServiceAccountJson) {
          await store.setSecret(site.id, "google.serviceAccountJson", input.googleServiceAccountJson);
        }
        if (input.googleOAuthToken) {
          await store.setSecret(site.id, "google.oauthAccessToken", input.googleOAuthToken);
        }
        if (input.googlePsiApiKey) {
          await store.setSecret(site.id, "google.psiApiKey", input.googlePsiApiKey);
        }
        const siteUrl = input.googleSiteUrl?.trim() || site.connections.google?.siteUrl || `sc-domain:${site.domain}`;
        const authMode =
          input.googleAuthMode ||
          (input.googleServiceAccountJson ? "service-account" : input.googleOAuthToken ? "oauth-token" : site.connections.google?.authMode) ||
          "service-account";
        // oauth mode uses the host-managed connection (`ctx.connections`), no secret is written here

        const [hasServiceAccount, hasOAuthToken, hasPsiApiKey] = await Promise.all([
          store.hasSecret(site.id, "google.serviceAccountJson"),
          store.hasSecret(site.id, "google.oauthAccessToken"),
          store.hasSecret(site.id, "google.psiApiKey"),
        ]);

        await store.updateSiteConnections(site.id, {
          ...site.connections,
          google: {
            siteUrl,
            kind: siteUrl.startsWith("sc-domain:") ? "domain" : "url-prefix",
            authMode,
            hasServiceAccount,
            hasOAuthToken,
            hasPsiApiKey,
          },
        });
      } else if (input.action === "configure_bing") {
        if (input.bingApiKey) {
          await store.setSecret(site.id, "bing.apiKey", input.bingApiKey);
        }
        const hasApiKey = await store.hasSecret(site.id, "bing.apiKey");
        const resolvedIndexNowKey = input.generateIndexNowKey
          ? generateRandomIndexNowKey()
          : input.indexNowKey?.trim() || site.connections.bing?.indexNowKey;

        await store.updateSiteConnections(site.id, {
          ...site.connections,
          bing: {
            siteUrl: input.bingSiteUrl?.trim() || site.connections.bing?.siteUrl || site.primaryUrl,
            hasApiKey,
            indexNowKey: resolvedIndexNowKey,
            indexNowKeyLocation: input.indexNowKeyLocation?.trim() || site.connections.bing?.indexNowKeyLocation,
          },
        });

        let indexNowCheck: { verified: boolean; location: string; status: number } | undefined;
        if (resolvedIndexNowKey) {
          indexNowCheck = await verifyIndexNowKeyFile(
            ctx,
            site.primaryUrl,
            resolvedIndexNowKey,
            input.indexNowKeyLocation,
          );
        }
        const updatedSite = store.findSiteByIdOrUrl(site.id)!;
        const snapshot = input.testAfterSave ? await refreshSiteObservatory(ctx, store, updatedSite, { includePerformance: false }) : undefined;
        return {
          ok: true,
          toolKind: "config",
          action: input.action,
          siteId: site.id,
          bingConfigured: hasApiKey,
          indexNow: resolvedIndexNowKey
            ? {
                keyFileName: `${resolvedIndexNowKey}.txt`,
                keyContent: resolvedIndexNowKey,
                expectedUrl: `${new URL(site.primaryUrl).origin}/${resolvedIndexNowKey}.txt`,
                verified: indexNowCheck?.verified ?? false,
                httpStatus: indexNowCheck?.status,
              }
            : null,
          testResult: snapshot?.bing
            ? { clicks: snapshot.bing.totals.clicks, impressions: snapshot.bing.totals.impressions, error: snapshot.bing.error }
            : undefined,
        };
      } else if (input.action === "configure_baidu") {
        if (input.baiduPushToken) {
          await store.setSecret(site.id, "baidu.pushToken", input.baiduPushToken);
        }
        const hasPushToken = await store.hasSecret(site.id, "baidu.pushToken");
        await store.updateSiteConnections(site.id, {
          ...site.connections,
          baidu: {
            site: input.baiduSite?.trim() || site.connections.baidu?.site || site.primaryUrl,
            hasPushToken,
            fastCrawlEligible: input.baiduFastCrawlEligible ?? site.connections.baidu?.fastCrawlEligible,
          },
        });
      } else if (input.action === "configure_cloudflare") {
        if (input.cloudflareApiToken) {
          await store.setSecret(site.id, "cloudflare.apiToken", input.cloudflareApiToken);
        }
        const effectiveToken = input.cloudflareApiToken || (await store.getSecret(site.id, "cloudflare.apiToken"));
        let zoneId = input.cloudflareZoneId?.trim() || site.connections.cloudflare?.zoneId || "";
        let accountId = input.cloudflareAccountId?.trim() || site.connections.cloudflare?.accountId;
        let discoveredZoneName: string | undefined = site.connections.cloudflare?.zoneName;

        if (!zoneId && effectiveToken) {
          try {
            const zones = await discoverCloudflareZones(ctx, effectiveToken, site.domain);
            const matched = zones[0];
            if (matched) {
              zoneId = matched.id;
              accountId = accountId || matched.accountId;
              discoveredZoneName = matched.name;
            }
          } catch (err) {
            return {
              ok: false,
              error: `Saved token could not auto-discover zone for ${site.domain}: ${err instanceof Error ? err.message : String(err)}. Pass cloudflareZoneId explicitly or add Zone:Read permission to the token.`,
            };
          }
        }

        if (!zoneId) {
          return {
            ok: false,
            error: `Cloudflare zoneId could not be discovered for ${site.domain}. Pass cloudflareZoneId or ensure the token has Zone:Read permission.`,
          };
        }

        await store.updateSiteConnections(site.id, {
          ...site.connections,
          cloudflare: {
            zoneId,
            accountId,
            zoneName: discoveredZoneName ?? site.domain,
            hasApiToken: Boolean(effectiveToken),
            hasBotManagement: input.cloudflareHasBotManagement ?? site.connections.cloudflare?.hasBotManagement,
          },
        });
      }

      const freshSite = store.findSiteByIdOrUrl(site.id)!;
      if (input.action === "test_connections" || input.testAfterSave) {
        const snapshot = await refreshSiteObservatory(ctx, store, freshSite, { includePerformance: false });
        return {
          ok: true,
          toolKind: "config",
          action: input.action,
          siteId: freshSite.id,
          domain: freshSite.domain,
          results: {
            google: snapshot.google
              ? { ok: !snapshot.google.error, clicks: snapshot.google.totals.clicks, impressions: snapshot.google.totals.impressions, error: snapshot.google.error }
              : "not_connected",
            bing: snapshot.bing
              ? { ok: !snapshot.bing.error, clicks: snapshot.bing.totals.clicks, indexNowVerified: snapshot.bing.indexNow?.keyFileVerified, error: snapshot.bing.error }
              : "not_connected",
            baidu: snapshot.baidu ? { pushConfigured: snapshot.baidu.pushConfigured, lastRemain: snapshot.baidu.lastRemain } : "not_connected",
            cloudflare: snapshot.cloudflare
              ? {
                  ok: !snapshot.cloudflare.error,
                  zoneId: snapshot.cloudflare.zoneId,
                  totalBotRequests: snapshot.cloudflare.totalBotRequests,
                  errorRate: snapshot.cloudflare.errorRate,
                  error: snapshot.cloudflare.error,
                }
              : "not_connected",
          },
        };
      }

      return {
        ok: true,
        toolKind: "config",
        action: input.action,
        siteId: freshSite.id,
        domain: freshSite.domain,
        message: "Connection settings saved securely.",
      };
    },
  });
}

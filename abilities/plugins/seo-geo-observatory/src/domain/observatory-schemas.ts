import { z } from "zod";
import type { ObservatoryPersistedState } from "./observatory-types";
import { ScheduleSettingsSchema } from "./schedule-settings";

export const CompetitorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  domains: z.array(z.string()).default([]),
});

export const GeoPromptItemSchema = z.object({
  id: z.string().min(1),
  cluster: z.string().min(1),
  text: z.string().min(1),
  locale: z.string().default("en"),
  intent: z.enum(["informational", "commercial", "comparison", "navigational"]).default("commercial"),
  createdAt: z.string(),
});

export const BrandProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  sameAs: z.array(z.string()).default([]),
  description: z.string().optional(),
  defaultLocale: z.string().default("en"),
  competitors: z.array(CompetitorSchema).default([]),
  prompts: z.array(GeoPromptItemSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const SiteProfileSchema = z.object({
  id: z.string().min(1),
  brandId: z.string().min(1),
  name: z.string().min(1),
  primaryUrl: z.string().url(),
  domain: z.string().min(1),
  locales: z.array(z.string()).default(["en"]),
  defaultLocale: z.string().default("en"),
  connections: z
    .object({
      google: z
        .object({
          siteUrl: z.string(),
          kind: z.enum(["domain", "url-prefix"]),
          authMode: z.enum(["service-account", "oauth-token", "gcloud-adc", "oauth"]),
          hasServiceAccount: z.boolean().optional(),
          hasOAuthToken: z.boolean().optional(),
          hasPsiApiKey: z.boolean().optional(),
        })
        .optional(),
      bing: z
        .object({
          siteUrl: z.string(),
          hasApiKey: z.boolean().optional(),
          indexNowKey: z.string().optional(),
          indexNowKeyLocation: z.string().optional(),
        })
        .optional(),
      baidu: z
        .object({
          site: z.string(),
          hasPushToken: z.boolean().optional(),
          fastCrawlEligible: z.boolean().optional(),
        })
        .optional(),
      cloudflare: z
        .object({
          accountId: z.string().optional(),
          zoneId: z.string(),
          zoneName: z.string().optional(),
          hasApiToken: z.boolean().optional(),
          hasBotManagement: z.boolean().optional(),
        })
        .optional(),
    })
    .default({}),
  repoBinding: z
    .object({
      rootPath: z.string().min(1),
      grantId: z.string().optional(),
      frameworkHint: z.string().optional(),
      contentPaths: z.array(z.string()).optional(),
    })
    .optional(),
  trackedUrls: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const DiscoverableEntitySchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    "site",
    "brand",
    "agent",
    "skill",
    "plugin",
    "mcp",
    "bundle",
    "package",
    "doc",
    "profile",
    "custom",
  ]),
  name: z.string().min(1),
  description: z.string().default(""),
  aliases: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  category: z.string().optional(),
  canonicalUrl: z.string().optional(),
  docsText: z.string().optional(),
  source: z.enum(["manual", "site", "brand", "vetta-marketplace"]).default("manual"),
  sourcePath: z.string().optional(),
  updatedAt: z.string(),
});

export const PersistedStateSchema = z.object({
  schemaVersion: z.literal(1),
  activeBrandId: z.string().nullable().default(null),
  activeSiteId: z.string().nullable().default(null),
  brands: z.array(BrandProfileSchema).default([]),
  sites: z.array(SiteProfileSchema).default([]),
  knownProjects: z
    .array(
      z.object({
        path: z.string().min(1),
        name: z.string().min(1),
        lastSeenAt: z.string(),
        spaceId: z.string().optional(),
        location: z.enum(["local", "ssh"]).optional(),
        source: z.enum(["vetta-project", "derived"]).optional(),
      }),
    )
    .default([]),
  auditRuns: z.record(z.array(z.any())).default({}),
  snapshots: z.record(z.any()).default({}),
  pushLedger: z.array(z.any()).default([]),
  geoProbes: z.record(z.array(z.any())).default({}),
  cliStatuses: z.array(z.any()).default([]),
  repoReports: z.record(z.any()).default({}),
  dismissedAlertIds: z.array(z.string()).default([]),
  entities: z.array(DiscoverableEntitySchema).default([]),
  scheduleSettings: ScheduleSettingsSchema,
});

export function createEmptyPersistedState(): ObservatoryPersistedState {
  return {
    schemaVersion: 1,
    activeBrandId: null,
    activeSiteId: null,
    brands: [],
    sites: [],
    knownProjects: [],
    auditRuns: {},
    snapshots: {},
    pushLedger: [],
    geoProbes: {},
    cliStatuses: [],
    repoReports: {},
    dismissedAlertIds: [],
    entities: [],
    scheduleSettings: {},
  };
}

export function normalizeUrlInput(raw: string): { primaryUrl: string; domain: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("URL cannot be empty");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported");
  }
  const domain = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  const primaryUrl = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  return { primaryUrl, domain };
}

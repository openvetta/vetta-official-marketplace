import { z } from "zod";

/** Vetta `api` ids; each one is also a wire protocol Billion Context recognises. */
export const UPSTREAM_PROTOCOLS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai"
] as const;
export type UpstreamProtocol = (typeof UPSTREAM_PROTOCOLS)[number];

const positiveInteger = z.number().int().positive().max(100_000_000);

const upstreamModelSchema = z.object({
  id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200).optional(),
  contextWindow: positiveInteger.optional(),
  maxTokens: positiveInteger.optional()
});
export type UpstreamModel = z.infer<typeof upstreamModelSchema>;

/** Host provider ids are 1-32 lowercase slug characters without dots. */
export const UPSTREAM_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/u;

export const upstreamSchema = z.object({
  id: z.string().regex(UPSTREAM_ID_PATTERN),
  name: z.string().trim().min(1).max(80),
  protocol: z.enum(UPSTREAM_PROTOCOLS),
  baseUrl: z.string().min(1),
  models: z.array(upstreamModelSchema).max(500)
});
export type Upstream = z.infer<typeof upstreamSchema>;

export const upstreamFileSchema = z.object({
  schemaVersion: z.literal(1),
  upstreams: z.array(upstreamSchema)
});

export type UpstreamFieldError =
  | "nameRequired"
  | "baseUrlInvalid"
  | "baseUrlCredentials"
  | "keyRequired"
  | "modelIdRequired"
  | "modelIdDuplicate"
  | "numberInvalid";

/**
 * The upstream base URL exactly as a client would configure it. It becomes part of
 * a path (`/bili/<url>`), so queries, fragments and embedded credentials are refused.
 */
export function normalizeBaseUrl(value: string): { baseUrl: string } | { error: UpstreamFieldError } {
  const trimmed = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: "baseUrlInvalid" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { error: "baseUrlInvalid" };
  if (parsed.username || parsed.password) return { error: "baseUrlCredentials" };
  if (parsed.search || parsed.hash) return { error: "baseUrlInvalid" };
  return { baseUrl: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/u, "") };
}

export function newUpstreamId(random: () => number = Math.random): string {
  return `u-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
}

export function parseUpstreamFile(raw: string | null): Upstream[] {
  if (raw === null) return [];
  const parsed = upstreamFileSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`upstreams.json is not valid: ${parsed.error.message}`);
  return parsed.data.upstreams;
}

export function serializeUpstreamFile(upstreams: readonly Upstream[]): string {
  return JSON.stringify({ schemaVersion: 1, upstreams }, null, 2);
}

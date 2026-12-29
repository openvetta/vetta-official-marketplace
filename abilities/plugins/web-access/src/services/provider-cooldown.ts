import type { SearchProviderId } from "../domain/search-types";
import { ProviderError } from "./network";

const MINUTE_MS = 60_000;
const MAX_COOLDOWN_MS = 60 * MINUTE_MS;

interface Cooldown {
  until: number;
  reason: string;
  /** The key or address that failed; a different one deserves a fresh try. */
  credential: string;
}

/** In memory only: restarting the app gives every provider a clean slate. */
const cooldowns = new Map<SearchProviderId, Cooldown>();

/** How long a failure is likely to last. Zero means the request was at fault, not the provider. */
export function cooldownMs(error: unknown): number {
  if (!(error instanceof ProviderError)) return MINUTE_MS;
  const { status, retryAfterSeconds } = error;
  if (status === 429) {
    return retryAfterSeconds === undefined ? 5 * MINUTE_MS : Math.min(retryAfterSeconds * 1000, MAX_COOLDOWN_MS);
  }
  if (status === 401 || status === 402 || status === 403) return 30 * MINUTE_MS;
  if (status >= 500) return MINUTE_MS;
  return 0;
}

export function startCooldown(provider: SearchProviderId, credential: string, error: unknown, reason: string): void {
  const duration = cooldownMs(error);
  if (duration > 0) cooldowns.set(provider, { until: Date.now() + duration, reason, credential });
}

export function clearCooldown(provider: SearchProviderId): void {
  cooldowns.delete(provider);
}

/** The failure a provider is still recovering from, if any. */
export function cooldownReason(provider: SearchProviderId, credential: string): string | undefined {
  const entry = cooldowns.get(provider);
  if (!entry || entry.credential !== credential || entry.until <= Date.now()) return undefined;
  return entry.reason;
}

export function resetCooldowns(): void {
  cooldowns.clear();
}

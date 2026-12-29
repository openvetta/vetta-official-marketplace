export type DriveErrorCode = "not_connected" | "not_found" | "forbidden" | "not_enabled" | "busy" | "too_large" | "unsupported" | "invalid" | "unreachable" | "unknown";

export class DriveError extends Error {
  constructor(readonly code: DriveErrorCode, message: string) {
    super(message);
    this.name = "DriveError";
  }
}

interface GoogleErrorBody {
  error?: { message?: string; status?: string; errors?: Array<{ reason?: string }>; details?: Array<{ reason?: string }> };
}

/** Google reports most problems as 403, so the reason decides, not the status. */
export function toDriveError(status: number, body: unknown): DriveError {
  const parsed = typeof body === "string" ? parse(body) : (body as GoogleErrorBody | null);
  const error = parsed?.error;
  const reasons = [...(error?.errors ?? []), ...(error?.details ?? [])].map(({ reason }) => reason ?? "");
  const has = (...names: string[]) => reasons.some((reason) => names.includes(reason));
  const message = (error?.message ?? `HTTP ${status}`).replace(/\s+/gu, " ").slice(0, 300);
  if (status === 401) return new DriveError("not_connected", message);
  if (status === 404) return new DriveError("not_found", message);
  if (status === 429 || status >= 500 || has("rateLimitExceeded", "userRateLimitExceeded", "RATE_LIMIT_EXCEEDED")) return new DriveError("busy", message);
  if (has("accessNotConfigured", "SERVICE_DISABLED")) return new DriveError("not_enabled", message);
  if (has("exportSizeLimitExceeded")) return new DriveError("too_large", message);
  if (status === 403) return new DriveError("forbidden", message);
  return new DriveError(status === 400 ? "invalid" : "unknown", message);
}

function parse(text: string): GoogleErrorBody | null {
  try {
    return JSON.parse(text) as GoogleErrorBody;
  } catch {
    return null;
  }
}

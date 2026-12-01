import { GhError } from "./gh-client";

/** What kind of failure happened, so the UI can explain it and offer the right next step. */
export type FailureKind = "offline" | "timeout" | "rate-limit" | "not-found" | "forbidden" | "auth" | "disabled" | "not-installed" | "unknown";

export interface Failure {
    kind: FailureKind;
    /** The original message, shown under "technical details". */
    detail: string;
}

const PATTERNS: Array<[FailureKind, RegExp]> = [
    ["rate-limit", /rate limit|secondary rate|abuse detection|HTTP 429/i],
    ["timeout", /timed? ?out|ETIMEDOUT|deadline exceeded/i],
    ["offline", /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|network is unreachable|could not resolve host|no such host|error connecting to|dial tcp|TLS handshake|socket hang up/i],
    ["not-found", /Could not resolve to a (Repository|node)|HTTP 404|Not Found|was not found/i],
    ["forbidden", /Resource not accessible|HTTP 403|SAML|forbidden|must have (push|admin|read) access/i],
    ["auth", /gh auth login|not logged in|HTTP 401|Bad credentials|authentication required/i],
];

/** Sorts any error from gh, the host or GitHub into a kind the user can act on. */
export function describeFailure(error: unknown): Failure {
    const detail = error instanceof Error ? error.message || String(error) : String(error ?? "");
    if (error instanceof GhError) {
        if (error.code === "not-installed") return { kind: "not-installed", detail };
        if (error.code === "command-disabled") return { kind: "disabled", detail };
        if (error.code === "not-authenticated") return { kind: "auth", detail: error.stderr || detail };
    }
    const text = error instanceof GhError ? `${detail} ${error.stderr}` : detail;
    for (const [kind, pattern] of PATTERNS) if (pattern.test(text)) return { kind, detail };
    return { kind: "unknown", detail };
}

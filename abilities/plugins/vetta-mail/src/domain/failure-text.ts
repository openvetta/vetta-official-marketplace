import type { MailFailure } from "../../service/src/contract";

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A sentence that says what to do next, followed by the server's own words when they add something. */
export function explainFailure(t: Translate, failure: MailFailure): string {
  const advice = t(`failure.${failure.code}`);
  const quotesServer = failure.message && ["rejected", "unknown", "tls_failed", "not_found", "invalid_request"].includes(failure.code);
  return quotesServer ? `${advice} (${failure.message})` : advice;
}

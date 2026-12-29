import { parseKeenablePage, parseKeenableResults } from "../domain/provider-responses";
import type { SearchHit } from "../domain/search-types";
import { describeStatus, errorMessageFromBody, headerValue, parseBody, type NetworkCall, type NetworkRequest, type NetworkResult } from "./network";

/**
 * Keenable's search and page reader work without a key on the public routes,
 * which are rate limited per IP. A saved key switches to the keyed routes and
 * uses that account's own quota instead. Search is also the last resort of the automatic
 * chain; the page reader runs only when the user picks Keenable.
 */
export const KEENABLE_SEARCH_ENDPOINT = "https://api.keenable.ai/v1/search";
export const KEENABLE_PUBLIC_SEARCH_ENDPOINT = "https://api.keenable.ai/v1/search/public";
export const KEENABLE_FETCH_ENDPOINT = "https://api.keenable.ai/v1/fetch";
export const KEENABLE_PUBLIC_FETCH_ENDPOINT = "https://api.keenable.ai/v1/fetch/public";

/** The public routes require an app name; it is sent on keyed calls too. */
const headers = (apiKey: string | undefined): Record<string, string> => ({
  "Content-Type": "application/json",
  "X-Keenable-Title": "Vetta",
  ...(apiKey ? { "X-API-Key": apiKey } : {})
});

/**
 * Keenable's error body puts the useful sentence (when to retry, where to top
 * up) in `message`, after a short `error` label. Nothing is tried after
 * Keenable, so 429 and 402 also say what the user can do next.
 */
async function callKeenable(call: NetworkRequest, apiKey: string | undefined, request: NetworkCall): Promise<NetworkResult> {
  const result = await call(request);
  if (result.ok) return result;

  const reason = describeStatus(result.status);
  const message = (parseBody(result.body) as { message?: unknown } | null | undefined)?.message;
  const detail = typeof message === "string" && message.trim() ? message.trim() : errorMessageFromBody(result.body);
  const retryAfter = result.status === 429 ? headerValue(result.headers, "Retry-After").trim() : "";
  const parts = [
    `Keenable returned HTTP ${result.status}${reason ? ` (${reason})` : ""}.`,
    detail,
    /^\d+$/u.test(retryAfter) && !/retry/iu.test(detail) ? `Retry after ${retryAfter} seconds.` : "",
    result.status === 429 && !apiKey ? "Add a free Keenable API key in Web Access settings to use your own quota." : ""
  ];
  throw new Error(parts.filter(Boolean).join(" "));
}

export async function keenableSearch(
  call: NetworkRequest,
  apiKey: string | undefined,
  query: string,
  count: number
): Promise<SearchHit[]> {
  const response = await callKeenable(
    call,
    apiKey,
    {
      url: apiKey ? KEENABLE_SEARCH_ENDPOINT : KEENABLE_PUBLIC_SEARCH_ENDPOINT,
      method: "POST",
      headers: headers(apiKey),
      json: { query, max_results: count },
      responseType: "text",
      timeoutMs: 30_000
    }
  );
  return parseKeenableResults(parseBody(response.body));
}

export async function keenableFetch(
  call: NetworkRequest,
  apiKey: string | undefined,
  url: string
): Promise<{ title: string; content: string; error?: string }> {
  const response = await callKeenable(
    call,
    apiKey,
    {
      url: apiKey ? KEENABLE_FETCH_ENDPOINT : KEENABLE_PUBLIC_FETCH_ENDPOINT,
      method: "POST",
      headers: headers(apiKey),
      json: { urls: [url] },
      responseType: "text",
      timeoutMs: 60_000
    }
  );
  return parseKeenablePage(parseBody(response.body));
}

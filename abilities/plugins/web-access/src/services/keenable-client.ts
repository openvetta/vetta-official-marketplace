import { parseKeenablePage, parseKeenableResults } from "../domain/provider-responses";
import type { SearchHit } from "../domain/search-types";
import { expectOk, parseBody, type NetworkRequest } from "./network";

/**
 * Keenable's search and page reader work without a key on the public routes,
 * which are rate limited per IP. A saved key switches to the keyed routes and
 * only lifts those limits. Neither is part of an automatic chain: both run only
 * when the user picks Keenable.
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

export async function keenableSearch(
  call: NetworkRequest,
  apiKey: string | undefined,
  query: string,
  count: number
): Promise<SearchHit[]> {
  const response = await expectOk(
    call,
    {
      url: apiKey ? KEENABLE_SEARCH_ENDPOINT : KEENABLE_PUBLIC_SEARCH_ENDPOINT,
      method: "POST",
      headers: headers(apiKey),
      json: { query, max_results: count },
      responseType: "text",
      timeoutMs: 30_000
    },
    "Keenable"
  );
  return parseKeenableResults(parseBody(response.body));
}

export async function keenableFetch(
  call: NetworkRequest,
  apiKey: string | undefined,
  url: string
): Promise<{ title: string; content: string; error?: string }> {
  const response = await expectOk(
    call,
    {
      url: apiKey ? KEENABLE_FETCH_ENDPOINT : KEENABLE_PUBLIC_FETCH_ENDPOINT,
      method: "POST",
      headers: headers(apiKey),
      json: { urls: [url] },
      responseType: "text",
      timeoutMs: 60_000
    },
    "Keenable"
  );
  return parseKeenablePage(parseBody(response.body));
}

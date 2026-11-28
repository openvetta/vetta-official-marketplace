import { parseDeepSeekPage, parseDeepSeekResults } from "../domain/provider-responses";
import type { SearchHit } from "../domain/search-types";
import { expectOk, parseBody, type NetworkRequest } from "./network";

/**
 * DeepSeek's Search and Fetch APIs share one base URL and one bearer key.
 * Both are billed per successful request, which is why the reader is only
 * used when the user picks it, never as an automatic fallback.
 */
export const DEEPSEEK_SEARCH_ENDPOINT = "https://api.deepseek.com/v1/tools/search";
export const DEEPSEEK_FETCH_ENDPOINT = "https://api.deepseek.com/v1/tools/fetch";

const authorizedHeaders = (apiKey: string): Record<string, string> => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${apiKey}`
});

export async function deepseekSearch(
  call: NetworkRequest,
  apiKey: string,
  query: string,
  count: number
): Promise<SearchHit[]> {
  const response = await expectOk(
    call,
    {
      url: DEEPSEEK_SEARCH_ENDPOINT,
      method: "POST",
      headers: authorizedHeaders(apiKey),
      json: { query, count },
      responseType: "text",
      timeoutMs: 30_000
    },
    "DeepSeek"
  );
  return parseDeepSeekResults(parseBody(response.body));
}

export async function deepseekFetch(
  call: NetworkRequest,
  apiKey: string,
  url: string
): Promise<{ title: string; content: string }> {
  const response = await expectOk(
    call,
    {
      url: DEEPSEEK_FETCH_ENDPOINT,
      method: "POST",
      headers: authorizedHeaders(apiKey),
      json: { url },
      responseType: "text",
      timeoutMs: 60_000
    },
    "DeepSeek"
  );
  return parseDeepSeekPage(parseBody(response.body));
}

import type { PluginContext } from "@vetta-org/plugin-sdk";
import { SERVICE_ID } from "./constants";
import type { UpstreamModel, UpstreamProtocol } from "./domain/upstream";

const TIMEOUT_MS = 20_000;

function modelsRequest(protocol: UpstreamProtocol, baseUrl: string, key: string): { path: string; headers: Record<string, string> } {
  const route = `/bili/${baseUrl}`;
  switch (protocol) {
    case "anthropic-messages":
      return { path: `${route}/v1/models?limit=1000`, headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } };
    case "google-generative-ai":
      return { path: `${route}/models?pageSize=1000`, headers: { "x-goog-api-key": key } };
    default:
      return { path: `${route}/models`, headers: { Authorization: `Bearer ${key}` } };
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function parseModels(protocol: UpstreamProtocol, body: unknown): UpstreamModel[] {
  const root = record(body);
  const models: UpstreamModel[] = [];
  if (protocol === "google-generative-ai") {
    for (const item of Array.isArray(root?.models) ? root.models : []) {
      const entry = record(item);
      const id = typeof entry?.name === "string" ? entry.name.replace(/^models\//u, "") : undefined;
      if (!id) continue;
      const contextWindow = positive(entry?.inputTokenLimit);
      const maxTokens = positive(entry?.outputTokenLimit);
      models.push({
        id,
        ...(typeof entry?.displayName === "string" && entry.displayName ? { name: entry.displayName } : {}),
        ...(contextWindow ? { contextWindow } : {}),
        ...(maxTokens ? { maxTokens } : {})
      });
    }
    return models;
  }
  for (const item of Array.isArray(root?.data) ? root.data : []) {
    const entry = record(item);
    if (typeof entry?.id !== "string" || !entry.id) continue;
    const displayName = typeof entry.display_name === "string" ? entry.display_name : undefined;
    models.push({ id: entry.id, ...(displayName ? { name: displayName } : {}) });
  }
  return models;
}

/**
 * Lists an upstream's models through this plugin's own proxy, so no extra network
 * permission is needed. Manual entry stays available when the upstream has no
 * models endpoint; this only reports why the list could not be read.
 */
export async function fetchUpstreamModels(
  context: PluginContext,
  draft: { protocol: UpstreamProtocol; baseUrl: string; apiKey: string }
): Promise<UpstreamModel[]> {
  const request = modelsRequest(draft.protocol, draft.baseUrl, draft.apiKey);
  const response = await context.services.request<unknown>(SERVICE_ID, {
    ...request,
    responseType: "json",
    timeoutMs: TIMEOUT_MS
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  return parseModels(draft.protocol, response.body);
}

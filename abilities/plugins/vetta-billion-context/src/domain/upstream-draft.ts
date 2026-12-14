import { normalizeBaseUrl, type Upstream, type UpstreamFieldError, type UpstreamProtocol } from "./upstream";

/** Form state: every field is the text the user typed. */
export type ModelDraft = { id: string; name: string; contextWindow: string; maxTokens: string };
export type UpstreamDraft = {
  id?: string;
  name: string;
  protocol: UpstreamProtocol;
  baseUrl: string;
  apiKey: string;
  models: ModelDraft[];
};

export type UpstreamDraftErrors = {
  name?: UpstreamFieldError;
  baseUrl?: UpstreamFieldError;
  apiKey?: UpstreamFieldError;
  models: Record<number, { id?: UpstreamFieldError; contextWindow?: UpstreamFieldError; maxTokens?: UpstreamFieldError }>;
};

export const EMPTY_MODEL_DRAFT: ModelDraft = { id: "", name: "", contextWindow: "", maxTokens: "" };

export function emptyDraft(): UpstreamDraft {
  return { name: "", protocol: "openai-completions", baseUrl: "", apiKey: "", models: [{ ...EMPTY_MODEL_DRAFT }] };
}

export function draftFromUpstream(upstream: Upstream): UpstreamDraft {
  return {
    id: upstream.id,
    name: upstream.name,
    protocol: upstream.protocol,
    baseUrl: upstream.baseUrl,
    apiKey: "",
    models: upstream.models.map((model) => ({
      id: model.id,
      name: model.name ?? "",
      contextWindow: model.contextWindow === undefined ? "" : String(model.contextWindow),
      maxTokens: model.maxTokens === undefined ? "" : String(model.maxTokens)
    }))
  };
}

function parseCount(text: string): { value?: number; error?: UpstreamFieldError } {
  const trimmed = text.trim().replaceAll(",", "");
  if (!trimmed) return {};
  if (!/^\d+$/u.test(trimmed)) return { error: "numberInvalid" };
  const value = Number(trimmed);
  return value > 0 && value <= 100_000_000 ? { value } : { error: "numberInvalid" };
}

export type DraftResult =
  | { ok: true; upstream: Omit<Upstream, "id">; apiKey: string | undefined }
  | { ok: false; errors: UpstreamDraftErrors };

/**
 * Turns the form into an upstream. A blank key is accepted only when the upstream
 * already has one stored; models without an id are rows the user never filled in.
 */
export function parseUpstreamDraft(draft: UpstreamDraft, hasStoredKey: boolean): DraftResult {
  const errors: UpstreamDraftErrors = { models: {} };
  const name = draft.name.trim();
  if (!name) errors.name = "nameRequired";
  const base = normalizeBaseUrl(draft.baseUrl);
  if ("error" in base) errors.baseUrl = base.error;
  const apiKey = draft.apiKey.trim();
  if (!apiKey && !hasStoredKey) errors.apiKey = "keyRequired";

  const models: Upstream["models"] = [];
  const seen = new Set<string>();
  draft.models.forEach((row, index) => {
    const isBlank = !row.id.trim() && !row.name.trim() && !row.contextWindow.trim() && !row.maxTokens.trim();
    if (isBlank) return;
    const rowErrors: UpstreamDraftErrors["models"][number] = {};
    const id = row.id.trim();
    if (!id) rowErrors.id = "modelIdRequired";
    else if (seen.has(id)) rowErrors.id = "modelIdDuplicate";
    seen.add(id);
    const context = parseCount(row.contextWindow);
    const output = parseCount(row.maxTokens);
    if (context.error) rowErrors.contextWindow = context.error;
    if (output.error) rowErrors.maxTokens = output.error;
    if (rowErrors.id || rowErrors.contextWindow || rowErrors.maxTokens) errors.models[index] = rowErrors;
    else models.push({
      id,
      ...(row.name.trim() ? { name: row.name.trim() } : {}),
      ...(context.value !== undefined ? { contextWindow: context.value } : {}),
      ...(output.value !== undefined ? { maxTokens: output.value } : {})
    });
  });

  if (errors.name || errors.baseUrl || errors.apiKey || Object.keys(errors.models).length > 0 || "error" in base) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    upstream: { name, protocol: draft.protocol, baseUrl: base.baseUrl, models },
    apiKey: apiKey || undefined
  };
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type ReactElement } from "react";
import type { SaveResult } from "../../../billion-context";
import { UPSTREAM_PROTOCOLS, type UpstreamModel, type UpstreamProtocol } from "../../../domain/upstream";
import { EMPTY_MODEL_DRAFT, type UpstreamDraft, type UpstreamDraftErrors } from "../../../domain/upstream-draft";
import { toDisplayErrorMessage } from "../../../error-message";
import { Button } from "../../../shared/components/button";
import { Dialog } from "../../../shared/components/dialog";
import { Spin } from "../../../shared/components/spin";
import { INPUT_CLASS, TextField } from "../../../shared/components/text-field";
import { FetchedModelPicker } from "./fetched-model-picker";
import { ModelRowsEditor } from "./model-rows-editor";

const NO_ERRORS: UpstreamDraftErrors = { models: {} };

/** Add or edit one upstream: where it lives, how to authenticate, and which models to expose. */
export function UpstreamDialog({ initial, hasStoredKey, serviceReady, onSave, onFetchModels, onClose }: {
  initial: UpstreamDraft;
  hasStoredKey: boolean;
  serviceReady: boolean;
  onSave: (draft: UpstreamDraft) => Promise<SaveResult>;
  onFetchModels: (draft: UpstreamDraft) => Promise<UpstreamModel[]>;
  onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<UpstreamDraftErrors>(NO_ERRORS);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string>();
  const [fetched, setFetched] = useState<UpstreamModel[]>();
  const patch = (next: Partial<UpstreamDraft>) => setDraft((current) => ({ ...current, ...next }));
  const fieldError = (code: string | undefined) => (code ? t(`upstream.error.${code}`) : undefined);
  const canFetch = serviceReady && draft.baseUrl.trim() !== "" && (draft.apiKey.trim() !== "" || hasStoredKey);

  async function save() {
    setSaving(true);
    setSaveError(undefined);
    try {
      const result = await onSave(draft);
      if (result.ok) onClose();
      else setErrors(result.errors);
    } catch (reason: unknown) {
      setSaveError(toDisplayErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  async function fetchModels() {
    setFetching(true);
    setFetchError(undefined);
    setFetched(undefined);
    try {
      setFetched(await onFetchModels(draft));
    } catch (reason: unknown) {
      setFetchError(toDisplayErrorMessage(reason));
    } finally {
      setFetching(false);
    }
  }

  function addFetched(selected: UpstreamModel[]) {
    const known = new Set(draft.models.map((row) => row.id.trim()));
    const added = selected.filter((model) => !known.has(model.id)).map((model) => ({
      id: model.id,
      name: model.name ?? "",
      contextWindow: model.contextWindow === undefined ? "" : String(model.contextWindow),
      maxTokens: model.maxTokens === undefined ? "" : String(model.maxTokens)
    }));
    const kept = draft.models.filter((row) => row.id.trim() || row.name.trim() || row.contextWindow.trim() || row.maxTokens.trim());
    patch({ models: [...kept, ...added] });
    setFetched(undefined);
  }

  return (
    <Dialog
      title={t(draft.id ? "upstream.editTitle" : "upstream.addTitle")}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          {saveError ? <p className="mr-auto text-xs text-destructive" role="alert">{saveError}</p> : null}
          <Button onClick={onClose}>{t("upstream.cancel")}</Button>
          <Button className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15" onClick={() => void save()} disabled={saving}>
            {saving ? <Spin /> : null}{t("upstream.save")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 px-4 py-3">
        <TextField label={t("upstream.name")} value={draft.name} placeholder={t("upstream.namePlaceholder")}
          error={fieldError(errors.name)} onChange={(event) => patch({ name: event.target.value })} />
        <div className="space-y-1">
          <label htmlFor="upstream-protocol" className="block text-xs font-medium text-foreground">{t("upstream.protocol")}</label>
          <select id="upstream-protocol" className={INPUT_CLASS} value={draft.protocol} onChange={(event) => patch({ protocol: event.target.value as UpstreamProtocol })}>
            {UPSTREAM_PROTOCOLS.map((protocol) => <option key={protocol} value={protocol}>{t(`protocol.${protocol}`)}</option>)}
          </select>
        </div>
        <TextField label={t("upstream.baseUrl")} value={draft.baseUrl} placeholder="https://api.example.com/v1" spellCheck={false}
          hint={t(`upstream.baseUrlHint.${draft.protocol}`)} error={fieldError(errors.baseUrl)}
          onChange={(event) => patch({ baseUrl: event.target.value })} />
        <TextField label={t("upstream.apiKey")} type="password" autoComplete="off" value={draft.apiKey}
          placeholder={hasStoredKey ? t("upstream.keyKeep") : ""} hint={t("upstream.keyHint")}
          error={fieldError(errors.apiKey)} onChange={(event) => patch({ apiKey: event.target.value })} />

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void fetchModels()} disabled={!canFetch || fetching}>
              {fetching ? <Spin /> : null}{t("upstream.fetchModels")}
            </Button>
            {!serviceReady ? <span className="text-[11px] text-muted-foreground">{t("upstream.fetchNeedsService")}</span> : null}
          </div>
          {fetchError ? <p className="text-xs text-destructive" role="alert">{t("upstream.fetchFailed", { details: fetchError })}</p> : null}
          {fetched ? (fetched.length === 0
            ? <p className="text-xs text-muted-foreground">{t("upstream.fetchedNone")}</p>
            : <FetchedModelPicker models={fetched} onAdd={addFetched} onCancel={() => setFetched(undefined)} />) : null}
        </div>

        <ModelRowsEditor rows={draft.models.length > 0 ? draft.models : [{ ...EMPTY_MODEL_DRAFT }]} errors={errors.models}
          onChange={(models) => patch({ models })} />
      </div>
    </Dialog>
  );
}

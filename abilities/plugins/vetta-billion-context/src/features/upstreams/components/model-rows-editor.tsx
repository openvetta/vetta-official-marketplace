import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import { EMPTY_MODEL_DRAFT, type ModelDraft, type UpstreamDraftErrors } from "../../../domain/upstream-draft";
import { Button } from "../../../shared/components/button";
import { INPUT_CLASS } from "../../../shared/components/text-field";

/** One editable row per exposed model: id, optional display name, context window and max output. */
export function ModelRowsEditor({ rows, errors, onChange }: {
  rows: ModelDraft[];
  errors: UpstreamDraftErrors["models"];
  onChange: (rows: ModelDraft[]) => void;
}): ReactElement {
  const { t } = useTranslation();
  const update = (index: number, patch: Partial<ModelDraft>) =>
    onChange(rows.map((row, position) => (position === index ? { ...row, ...patch } : row)));
  const errorText = (code: string | undefined) => (code ? t(`upstream.error.${code}`) : undefined);

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-foreground">{t("upstream.models")}</legend>
      <p className="text-[11px] leading-relaxed text-muted-foreground">{t("upstream.modelsHint")}</p>
      <ul className="space-y-2">
        {rows.map((row, index) => {
          const rowErrors = errors[index];
          const label = (key: string) => `${t(key)} ${index + 1}`;
          return (
            <li key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
              <div>
                <input className={INPUT_CLASS} aria-label={label("upstream.modelId")} placeholder={t("upstream.modelId")} value={row.id}
                  aria-invalid={rowErrors?.id ? true : undefined} onChange={(event) => update(index, { id: event.target.value })} />
                {rowErrors?.id ? <span className="block text-[11px] text-destructive" role="alert">{errorText(rowErrors.id)}</span> : null}
              </div>
              <input className={INPUT_CLASS} aria-label={label("upstream.modelName")} placeholder={t("upstream.modelName")} value={row.name}
                onChange={(event) => update(index, { name: event.target.value })} />
              <div>
                <input className={INPUT_CLASS} inputMode="numeric" aria-label={label("upstream.contextWindow")} placeholder={t("upstream.contextWindow")} value={row.contextWindow}
                  aria-invalid={rowErrors?.contextWindow ? true : undefined} onChange={(event) => update(index, { contextWindow: event.target.value })} />
                {rowErrors?.contextWindow ? <span className="block text-[11px] text-destructive" role="alert">{errorText(rowErrors.contextWindow)}</span> : null}
              </div>
              <div>
                <input className={INPUT_CLASS} inputMode="numeric" aria-label={label("upstream.maxTokens")} placeholder={t("upstream.maxTokens")} value={row.maxTokens}
                  aria-invalid={rowErrors?.maxTokens ? true : undefined} onChange={(event) => update(index, { maxTokens: event.target.value })} />
                {rowErrors?.maxTokens ? <span className="block text-[11px] text-destructive" role="alert">{errorText(rowErrors.maxTokens)}</span> : null}
              </div>
              <Button aria-label={label("upstream.removeModel")} onClick={() => onChange(rows.filter((_, position) => position !== index))}>×</Button>
            </li>
          );
        })}
      </ul>
      <Button onClick={() => onChange([...rows, { ...EMPTY_MODEL_DRAFT }])}>{t("upstream.addModel")}</Button>
    </fieldset>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { useMemo, useState, type ReactElement } from "react";
import type { UpstreamModel } from "../../../domain/upstream";
import { Button } from "../../../shared/components/button";
import { INPUT_CLASS } from "../../../shared/components/text-field";

const VISIBLE_LIMIT = 100;

/** Choose which of the models an upstream listed to add; large gateways list hundreds. */
export function FetchedModelPicker({ models, onAdd, onCancel }: {
  models: UpstreamModel[];
  onAdd: (selected: UpstreamModel[]) => void;
  onCancel: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? models.filter((model) => model.id.toLowerCase().includes(needle)) : models;
  }, [models, query]);
  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <div className="space-y-2 rounded-lg border border-border/50 bg-card/30 p-3">
      <p className="text-xs font-medium text-foreground">{t("upstream.fetchedTitle", { count: models.length })}</p>
      <input type="search" className={INPUT_CLASS} value={query} placeholder={t("upstream.filterModels")} aria-label={t("upstream.filterModels")}
        onChange={(event) => setQuery(event.target.value)} />
      <ul className="max-h-48 space-y-1 overflow-y-auto">
        {filtered.slice(0, VISIBLE_LIMIT).map((model) => (
          <li key={model.id}>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
              <input type="checkbox" checked={selected.has(model.id)} onChange={() => toggle(model.id)} />
              <span className="truncate">{model.id}</span>
            </label>
          </li>
        ))}
      </ul>
      {filtered.length > VISIBLE_LIMIT ? <p className="text-[11px] text-muted-foreground">{t("upstream.refineFilter", { count: filtered.length - VISIBLE_LIMIT })}</p> : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{t("upstream.cancel")}</Button>
        <Button className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15" disabled={selected.size === 0}
          onClick={() => onAdd(models.filter((model) => selected.has(model.id)))}>{t("upstream.addSelected", { count: selected.size })}</Button>
      </div>
    </div>
  );
}

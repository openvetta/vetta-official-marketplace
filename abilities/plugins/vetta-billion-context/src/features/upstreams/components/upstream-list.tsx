import { useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type ReactElement } from "react";
import type { BillionContext } from "../../../billion-context";
import { emptyDraft, draftFromUpstream, type UpstreamDraft } from "../../../domain/upstream-draft";
import { toDisplayErrorMessage } from "../../../error-message";
import { Button } from "../../../shared/components/button";
import { useUpstreams } from "../hooks/use-upstreams";
import { UpstreamDialog } from "./upstream-dialog";
import { UpstreamRow } from "./upstream-row";

type Editing = { draft: UpstreamDraft; hasStoredKey: boolean };

/** The upstreams the user routes through Billion Context, with add, edit and remove. */
export function UpstreamList({ billionContext, serviceReady }: { billionContext: BillionContext; serviceReady: boolean }): ReactElement {
  const { t } = useTranslation();
  const { upstreams, publishedCount, reload } = useUpstreams(billionContext);
  const [editing, setEditing] = useState<Editing>();
  const [error, setError] = useState<string>();

  async function remove(id: string) {
    setError(undefined);
    try {
      await billionContext.removeUpstream(id);
      await reload();
    } catch (reason: unknown) {
      billionContext.reportError("error.remove", reason);
      setError(t("upstream.removeFailed", { details: toDisplayErrorMessage(reason) }));
    }
  }

  return (
    <section className="space-y-3" aria-label={t("upstream.title")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-foreground">{t("upstream.title")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("upstream.subtitle")}</p>
        </div>
        <Button className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
          onClick={() => setEditing({ draft: emptyDraft(), hasStoredKey: false })}>{t("upstream.add")}</Button>
      </div>
      {error ? <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{error}</p> : null}
      {upstreams && upstreams.length === 0 ? <p className="rounded-lg border border-dashed border-border/50 px-3.5 py-4 text-xs text-muted-foreground">{t("upstream.empty")}</p> : null}
      <ul className="space-y-2">
        {(upstreams ?? []).map((upstream) => (
          <UpstreamRow key={upstream.id} upstream={upstream}
            onEdit={() => void billionContext.hasStoredKey(upstream.id).then((hasStoredKey) => setEditing({ draft: draftFromUpstream(upstream), hasStoredKey }))}
            onRemove={() => void remove(upstream.id)} />
        ))}
      </ul>
      {publishedCount !== undefined && publishedCount > 0 ? (
        <p className="text-[11px] text-emerald-400" role="status">{t("upstream.published", { count: publishedCount })}</p>
      ) : null}
      {editing ? (
        <UpstreamDialog initial={editing.draft} hasStoredKey={editing.hasStoredKey} serviceReady={serviceReady}
          onSave={async (draft) => {
            try {
              const result = await billionContext.saveUpstream(draft);
              if (result.ok) await reload();
              return result;
            } catch (reason: unknown) {
              billionContext.reportError("error.save", reason);
              throw reason;
            }
          }}
          onFetchModels={(draft) => billionContext.fetchModels(draft)}
          onClose={() => setEditing(undefined)} />
      ) : null}
    </section>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { Upstream } from "../../../domain/upstream";
import { Button } from "../../../shared/components/button";

export function UpstreamRow({ upstream, onEdit, onRemove }: {
  upstream: Upstream;
  onEdit: () => void;
  onRemove: () => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/50 bg-card/25 px-3.5 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{upstream.name}</p>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {t(`protocol.${upstream.protocol}`)} · {upstream.baseUrl} · {t("upstream.modelCount", { count: upstream.models.length })}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button aria-label={`${t("upstream.edit")} ${upstream.name}`} onClick={onEdit}>{t("upstream.edit")}</Button>
        <Button aria-label={`${t("upstream.remove")} ${upstream.name}`} onClick={onRemove}>{t("upstream.remove")}</Button>
      </div>
    </li>
  );
}

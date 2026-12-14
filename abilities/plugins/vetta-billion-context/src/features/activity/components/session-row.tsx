import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import type { ProxySession } from "../../../domain/proxy-activity";
import { countKey } from "../../../shared/formatters/count-key";
import { formatTokenCount } from "../../../shared/formatters/token-count";

const FOLDED_STRIPES =
  "bg-primary/15 [background-image:repeating-linear-gradient(135deg,color-mix(in_srgb,var(--primary)_45%,transparent)_0_2px,transparent_2px_6px)]";

/**
 * One conversation the proxy handled. The bar is the model's context window:
 * the solid part is what the model receives now, the striped part is what has
 * been folded away and would otherwise be sent as well.
 */
export function SessionRow({ session }: { session: ProxySession }): ReactElement {
  const { t } = useTranslation();
  const contextWindow = session.contextWindow;
  const used = contextWindow ? Math.min(1, session.contextTokens / contextWindow) : 0;
  const folded = contextWindow ? Math.min(1 - used, session.foldedTokens / contextWindow) : 0;
  const facts = [
    contextWindow
      ? t("activity.session.context", { used: formatTokenCount(session.contextTokens), window: formatTokenCount(contextWindow) })
      : t("activity.session.contextNoWindow", { used: formatTokenCount(session.contextTokens) }),
    ...(session.foldedTokens > 0 ? [t("activity.session.folded", { count: formatTokenCount(session.foldedTokens) })] : []),
    t(countKey("activity.session.compressions", session.compressions), { count: session.compressions }),
    t(countKey("activity.session.requests", session.requests), { count: session.requests })
  ];
  return (
    <li className="space-y-1.5 py-2.5">
      <div className="flex items-baseline justify-between gap-4">
        <p className="min-w-0 truncate text-sm text-foreground">{session.title ?? t("activity.session.untitled")}</p>
        {session.model ? <span className="shrink-0 text-xs text-muted-foreground">{session.model}</span> : null}
      </div>
      {contextWindow ? (
        <div className="flex h-1.5 overflow-hidden rounded-sm bg-muted" aria-hidden="true">
          <span className="bg-primary" style={{ width: `${used * 100}%` }} />
          <span className={FOLDED_STRIPES} style={{ width: `${folded * 100}%` }} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{facts.join(" · ")}</p>
    </li>
  );
}

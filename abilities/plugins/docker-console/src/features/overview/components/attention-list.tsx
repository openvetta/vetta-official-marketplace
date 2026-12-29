import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { SectionHeading } from "../../../shared/components/section-heading";
import { formatRelative } from "../../../shared/formatters/local-time";
import type { AttentionItem } from "../services/attention-items";

export function AttentionList({ items, now, onOpen }: {
  items: readonly AttentionItem[];
  now: number;
  onOpen: (item: AttentionItem) => void;
}): ReactElement {
  const { t, locale } = useTranslation();
  return (
    <section aria-label={t("overview.attention.title")}>
      <SectionHeading title={t("overview.attention.title")} count={items.length > 0 ? items.length : undefined} />
      {items.length === 0 ? (
        <p className="flex items-center gap-2 py-3 text-[12px] text-muted-foreground">
          <span aria-hidden="true" className="icon-[solar--check-circle-linear] size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          {t("overview.attention.clear")}
        </p>
      ) : (
        <ul className="-mx-2 mt-1">
          {items.map((item) => (
            <li key={`${item.kind}:${item.id}`}>
              <AttentionRow item={item} now={now} onOpen={onOpen} t={t} locale={locale} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AttentionRow({ item, now, onOpen, t, locale }: {
  item: AttentionItem;
  now: number;
  onOpen: (item: AttentionItem) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  locale: string;
}): ReactElement {
  const icon = item.kind === "operation" ? "icon-[solar--shield-user-linear] text-amber-600 dark:text-amber-400" : "icon-[solar--danger-triangle-linear] text-red-600 dark:text-red-400";
  const actionLabel = item.kind === "incident"
    ? t("overview.attention.openIncident")
    : item.kind === "operation"
      ? t("overview.attention.openOperation")
      : t("overview.attention.openContainer");
  const time = item.kind === "container" ? null : formatRelative(Math.min(item.at, now), locale, now);

  let headline: ReactElement;
  let detail: string | null = null;
  if (item.kind === "incident") {
    headline = (
      <>
        <span className="font-mono text-[12px] text-foreground">{item.containerName}</span>
        <span className="text-[12px] text-foreground/80">{t(`overview.incident.${item.incidentKind}`)}</span>
        {item.occurrences > 1 ? (
          <span title={t("overview.attention.occurrences", { count: item.occurrences })} className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {t("overview.attention.occurrences", { count: item.occurrences })}
          </span>
        ) : null}
      </>
    );
  } else if (item.kind === "operation") {
    headline = (
      <>
        <span className="font-mono text-[12px] text-foreground">{item.containerName}</span>
        <span className="text-[12px] text-amber-600 dark:text-amber-400">{t("overview.attention.waiting")}</span>
      </>
    );
    detail = item.reason || item.command;
  } else {
    const reason = item.reason === "exited"
      ? t("overview.danger.exited", { code: item.exitCode })
      : t(`overview.danger.${item.reason}`);
    headline = (
      <>
        <span className="font-mono text-[12px] text-foreground">{item.containerName}</span>
        <span className="text-[12px] text-red-600 dark:text-red-400">{reason}</span>
      </>
    );
  }

  return (
    <button
      type="button"
      title={actionLabel}
      onClick={() => onOpen(item)}
      className="group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.05]"
    >
      <span aria-hidden="true" className={`${icon} size-4 shrink-0`} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">{headline}</span>
        {detail ? <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">{detail}</span> : null}
      </span>
      {time ? <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground/80">{time}</span> : null}
      <span aria-hidden="true" className="icon-[solar--alt-arrow-right-linear] size-3.5 shrink-0 text-muted-foreground/40 transition-transform group-hover:translate-x-0.5 group-hover:text-muted-foreground" />
    </button>
  );
}

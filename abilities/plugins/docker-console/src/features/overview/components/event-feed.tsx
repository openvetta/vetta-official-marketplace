import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement, useMemo } from "react";
import type { DockerEvent } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { formatRelative } from "../../../shared/formatters/local-time";
import { buildEventFeed } from "../services/event-feed";

export function EventFeed({ events, now, resolveContainer, onOpenContainer }: {
  events: readonly DockerEvent[];
  now: number;
  resolveContainer?: (id: string) => string | undefined;
  onOpenContainer: (name: string) => void;
}): ReactElement {
  const { t, locale } = useTranslation();
  const items = useMemo(() => buildEventFeed(events, resolveContainer), [events, resolveContainer]);

  return (
    <section aria-label={t("overview.events.title")}>
      <SectionHeading title={t("overview.events.title")} />
      {items.length === 0 ? (
        <p className="py-3 text-[12px] text-muted-foreground">{t("overview.events.empty")}</p>
      ) : (
        <ul className="mt-1 max-h-[400px] overflow-y-auto pr-1">
          {items.map((item) => {
            const text = t(item.message.key, item.message.params);
            const content = (
              <>
                <span className="min-w-0 flex-1 break-words text-[12px] leading-snug text-foreground/85 group-hover:text-foreground">{text}</span>
                {item.kind === "event" && item.count > 1 ? (
                  <span
                    title={t("overview.events.repeated", { count: item.count })}
                    className="mt-px shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground"
                  >
                    ×{item.count}
                  </span>
                ) : null}
                <span className="mt-px w-[88px] shrink-0 whitespace-nowrap text-right font-mono text-[10.5px] tabular-nums text-muted-foreground/80">
                  {formatRelative(Math.min(item.lastAt, now), locale, now)}
                </span>
              </>
            );
            return (
              <li key={item.key}>
                {item.containerName ? (
                  <button
                    type="button"
                    onClick={() => onOpenContainer(item.containerName!)}
                    className="group flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.05]"
                  >
                    {content}
                  </button>
                ) : (
                  <div className="group flex w-full items-start gap-3 px-2 py-1.5">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

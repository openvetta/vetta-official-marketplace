import { useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type ReactElement } from "react";
import type { CapabilityLimitation } from "../../../../service/src/contract";
import { limitationCopy } from "../../../shared/i18n/limitation-copy";

/** Calm plain-language explanation for every limitation code; never warning-colored. */
export function LimitationsPanel({
  limitations,
}: {
  limitations: readonly CapabilityLimitation[];
}): ReactElement | null {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (limitations.length === 0) return null;
  return (
    <section
      aria-label={t("limitations.more", { count: limitations.length })}
      className="rounded-2xl bg-foreground/[0.025] px-5 py-3"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-foreground/80">
          <span aria-hidden="true" className="icon-[solar--info-circle-linear] size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{t("limitations.more", { count: limitations.length })}</span>
        </span>
        <span
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted-foreground ${
            open ? "icon-[solar--alt-arrow-up-linear]" : "icon-[solar--alt-arrow-down-linear]"
          }`}
        />
      </button>
      {open ? (
        <div className="mt-3 space-y-3">
          <div className="space-y-1">
            <p className="text-[12px] font-medium text-foreground/85">{t("limitations.title")}</p>
            <p className="text-[12px] leading-relaxed text-muted-foreground">{t("limitations.subtitle")}</p>
          </div>
          <ul className="flex flex-col gap-3">
            {limitations.map((item) => {
              const copy = limitationCopy(item.code, t);
              return (
                <li key={item.code} className="flex flex-col gap-0.5">
                  <p className="text-[12px] font-medium text-foreground/85">{copy.title}</p>
                  <p className="text-[12px] leading-relaxed text-muted-foreground">{copy.impact}</p>
                  <p className="text-[12px] leading-relaxed text-muted-foreground">{copy.advice}</p>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { SectionHeading } from "../../../shared/components/section-heading";

/** Same block sizes as the loaded page, so the first samples do not make the layout jump. */
export function OverviewSkeleton(): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="h-full min-h-0 overflow-hidden" aria-busy="true">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-8 px-6 py-5">
        <section>
          <SectionHeading title={t("overview.system.title")} />
          <div className="mt-5 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_220px]">
            <div className="flex flex-col gap-5">
              {[0, 1].map((index) => (
                <div key={index} className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between">
                    <div className="h-3.5 w-20 rounded bg-foreground/[0.06]" />
                    <div className="h-3 w-24 rounded bg-foreground/[0.04]" />
                  </div>
                  <div className="flex items-stretch gap-2">
                    <div className="h-20 min-w-0 flex-1 animate-pulse rounded-lg bg-foreground/[0.04] motion-reduce:animate-none" />
                    <div className="h-20 w-11 shrink-0" />
                  </div>
                  <div className="flex items-center justify-between pr-[52px]">
                    <div className="h-2.5 w-10 rounded bg-foreground/[0.03]" />
                    <div className="h-2.5 w-10 rounded bg-foreground/[0.03]" />
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-row gap-6 lg:flex-col lg:gap-0 lg:border-l lg:border-foreground/[0.08] lg:pl-8">
              {[0, 1, 2].map((index) => (
                <div key={index} className="flex flex-col gap-2 lg:py-4 lg:first:pt-0 lg:last:pb-0 lg:[&:not(:first-child)]:border-t lg:[&:not(:first-child)]:border-foreground/[0.08]">
                  <div className="h-6 w-12 animate-pulse rounded bg-foreground/[0.06] motion-reduce:animate-none" />
                  <div className="h-3 w-16 rounded bg-foreground/[0.04]" />
                </div>
              ))}
            </div>
          </div>
        </section>
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-8">
            <section>
              <SectionHeading title={t("overview.attention.title")} />
              <div className="mt-3 h-9 animate-pulse rounded-lg bg-foreground/[0.04] motion-reduce:animate-none" />
            </section>
            <section>
              <SectionHeading title={t("overview.events.title")} />
              <div className="mt-3 flex flex-col gap-2.5">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} className="h-4 animate-pulse rounded bg-foreground/[0.04] motion-reduce:animate-none" />
                ))}
              </div>
            </section>
          </div>
          <section>
            <SectionHeading title={t("overview.top.title")} />
            <div className="mt-3 grid grid-cols-2 gap-6">
              {[0, 1].map((column) => (
                <div key={column} className="flex flex-col gap-3">
                  {[0, 1, 2, 3].map((index) => (
                    <div key={index} className="h-5 animate-pulse rounded bg-foreground/[0.04] motion-reduce:animate-none" />
                  ))}
                </div>
              ))}
            </div>
          </section>
        </div>
        <span role="status" className="sr-only">{t("overview.loading")}</span>
      </div>
    </div>
  );
}

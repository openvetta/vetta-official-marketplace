import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { SolarIcon, type SolarIconName } from "../../../shared/components/solar-icon";

const SUGGESTIONS: ReadonlyArray<{ key: string; icon: SolarIconName }> = [
	{ key: "suggest.status", icon: "eye" },
	{ key: "suggest.explain", icon: "idea" },
	{ key: "suggest.next", icon: "checklist" },
];

const TRAITS: ReadonlyArray<{ key: string; icon: SolarIconName }> = [
	{ key: "trait.reads", icon: "read" },
	{ key: "trait.noTools", icon: "noTools" },
	{ key: "trait.keepsGoing", icon: "keepGoing" },
];

/** First screen of a thread: what Side Chat is, plus a few questions to start with. */
export function SideChatEmpty({ onAsk, disabled }: { onAsk: (question: string) => void; disabled: boolean }): ReactElement {
	const { t } = useTranslation();
	return (
		<div className="flex min-h-full flex-col justify-center gap-7 px-5 py-6">
			<div className="flex flex-col items-center gap-3 text-center">
				<div className="relative">
					<div aria-hidden className="absolute -inset-4 rounded-full bg-primary/20 blur-2xl" />
					<div className="relative flex size-12 items-center justify-center rounded-2xl bg-linear-to-br from-primary to-primary/70 text-primary-foreground shadow-lg shadow-primary/25 ring-1 ring-white/20 ring-inset">
						<SolarIcon name="chatBold" className="size-6" />
					</div>
				</div>
				<div className="flex flex-col gap-1.5">
					<h2 className="text-[15px] font-semibold tracking-tight text-foreground">{t("empty.title")}</h2>
					<p className="mx-auto max-w-64 text-[12px] leading-relaxed text-muted-foreground">{t("empty.body")}</p>
				</div>
				<ul className="flex flex-wrap justify-center gap-1.5">
					{TRAITS.map(({ key, icon }) => (
						<li key={key} className="inline-flex items-center gap-1 rounded-full bg-primary/8 px-2 py-0.5 text-[11px] text-primary">
							<SolarIcon name={icon} className="size-3" />
							{t(key)}
						</li>
					))}
				</ul>
			</div>

			<div className="flex flex-col gap-2">
				<p className="px-1 text-[11px] font-medium text-muted-foreground/70">{t("suggest.title")}</p>
				{SUGGESTIONS.map(({ key, icon }) => (
					<button
						key={key}
						type="button"
						disabled={disabled}
						onClick={() => onAsk(t(key))}
						className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-card/40 py-2 pr-2.5 pl-2 text-left text-[12.5px] text-foreground/90 transition-all hover:border-primary/40 hover:bg-primary/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
					>
						<span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
							<SolarIcon name={icon} className="size-3.5" />
						</span>
						<span className="min-w-0 flex-1">{t(key)}</span>
						<SolarIcon name="arrow" className="size-3.5 text-muted-foreground/40 transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
					</button>
				))}
			</div>
		</div>
	);
}

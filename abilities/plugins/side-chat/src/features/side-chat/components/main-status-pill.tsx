import { useTranslation } from "@vetta-org/plugin-sdk";
import { cn } from "@vetta-org/ui";
import type { ReactElement } from "react";

/** Whether the main agent is busy, tinted with the theme colour while it works. */
export function MainStatusPill({ running }: { running: boolean }): ReactElement {
	const { t } = useTranslation();
	return (
		<span
			title={running ? t("status.runningHint") : t("status.idleHint")}
			className={cn(
				"inline-flex shrink-0 items-center gap-1.5 rounded-full py-0.5 pr-2 pl-1.5 text-[11px] font-medium",
				running ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
			)}
		>
			<span className="relative flex size-1.5">
				{running ? <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/70" /> : null}
				<span className={cn("relative inline-flex size-1.5 rounded-full", running ? "bg-primary" : "bg-muted-foreground/50")} />
			</span>
			{running ? t("status.running") : t("status.idle")}
		</span>
	);
}

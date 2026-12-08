import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { SolarIcon } from "../../../shared/components/solar-icon";

/** Marks a reply as Side Chat's, so it never reads as the main agent speaking. */
export function ReplyBadge({ streaming }: { streaming: boolean }): ReactElement {
	const { t } = useTranslation();
	return (
		<div className="flex items-center gap-1.5">
			<span className="flex size-[18px] items-center justify-center rounded-md bg-linear-to-br from-primary to-primary/70 text-primary-foreground shadow-sm shadow-primary/20">
				<SolarIcon name="spark" className="size-2.5" />
			</span>
			<span className="text-[11.5px] font-medium text-foreground/80">{t("reply.name")}</span>
			{streaming ? (
				<span aria-hidden className="ml-0.5 flex items-center gap-0.5">
					<span className="size-1 animate-bounce rounded-full bg-primary/70 [animation-delay:-0.3s]" />
					<span className="size-1 animate-bounce rounded-full bg-primary/70 [animation-delay:-0.15s]" />
					<span className="size-1 animate-bounce rounded-full bg-primary/70" />
				</span>
			) : null}
		</div>
	);
}

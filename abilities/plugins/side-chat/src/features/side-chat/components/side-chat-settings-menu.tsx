import { useTranslation } from "@vetta-org/plugin-sdk";
import {
	ButtonGroupItem,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@vetta-org/ui";
import type { ReactElement } from "react";
import { CONTEXT_DEPTHS, type ContextDepth } from "../../../domain/side-chat-settings";
import { SolarIcon } from "../../../shared/components/solar-icon";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

/** Button-group item that opens the context-depth choice. */
export function SideChatSettingsMenu({ depth, onDepthChange }: { depth: ContextDepth; onDepthChange: (depth: ContextDepth) => void }): ReactElement {
	const { t } = useTranslation();
	const depthLabel = (value: ContextDepth) => (value === 0 ? t("depth.all") : t("depth.turns", { count: value }));
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<ButtonGroupItem icon={<SolarIcon name="settings" />} aria-label={t("settings.label")} title={t("settings.label")} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-52" {...PLUGIN_SCOPE_PROPS}>
				<DropdownMenuLabel>{t("settings.depth")}</DropdownMenuLabel>
				<DropdownMenuRadioGroup value={String(depth)} onValueChange={(value) => onDepthChange(Number(value) as ContextDepth)}>
					{CONTEXT_DEPTHS.map((value) => (
						<DropdownMenuRadioItem key={value} value={String(value)}>
							{depthLabel(value)}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

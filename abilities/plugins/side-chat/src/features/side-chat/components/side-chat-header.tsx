import { useTranslation } from "@vetta-org/plugin-sdk";
import { ButtonGroup } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ContextDepth } from "../../../domain/side-chat-settings";
import { ClearChatButton } from "./clear-chat-button";
import { MainStatusPill } from "./main-status-pill";
import { SideChatSettingsMenu } from "./side-chat-settings-menu";

/** Main-agent status and how much of the conversation is read, plus settings. */
export function SideChatHeader({
	mainRunning,
	depth,
	onDepthChange,
	canClear,
	onClear,
}: {
	mainRunning: boolean;
	depth: ContextDepth;
	onDepthChange: (depth: ContextDepth) => void;
	canClear: boolean;
	onClear: () => void;
}): ReactElement {
	const { t } = useTranslation();
	return (
		<header className="relative flex h-12 shrink-0 items-center gap-2 pr-2 pl-3">
			<MainStatusPill running={mainRunning} />
			<span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground/80">
				{depth === 0 ? t("depth.allShort") : t("depth.turnsShort", { count: depth })}
			</span>
			<ButtonGroup>
				<ClearChatButton disabled={!canClear} onClear={onClear} />
				<SideChatSettingsMenu depth={depth} onDepthChange={onDepthChange} />
			</ButtonGroup>
		</header>
	);
}

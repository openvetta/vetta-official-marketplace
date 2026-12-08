import { cn } from "@vetta-org/ui";
import type { ReactElement } from "react";

/**
 * Solar icons used by the panel. Every class is written out literally so Tailwind's Iconify
 * plugin generates it; a class assembled at runtime would render as an empty box.
 */
const ICONS = {
	chat: "icon-[solar--chat-round-dots-linear]",
	send: "icon-[solar--arrow-up-linear]",
	stop: "icon-[solar--stop-bold]",
	copy: "icon-[solar--copy-linear]",
	copied: "icon-[solar--check-read-linear]",
	toMain: "icon-[solar--square-share-line-linear]",
	retry: "icon-[solar--restart-linear]",
	settings: "icon-[solar--tuning-2-linear]",
	clear: "icon-[solar--eraser-linear]",
	arrow: "icon-[solar--alt-arrow-right-linear]",
	error: "icon-[solar--danger-circle-linear]",
	spark: "icon-[solar--stars-minimalistic-bold]",
	chatBold: "icon-[solar--chat-round-dots-bold]",
	eye: "icon-[solar--eye-linear]",
	idea: "icon-[solar--lightbulb-minimalistic-linear]",
	checklist: "icon-[solar--checklist-minimalistic-linear]",
	read: "icon-[solar--document-text-linear]",
	noTools: "icon-[solar--shield-check-linear]",
	keepGoing: "icon-[solar--play-circle-linear]",
} as const;

export type SolarIconName = keyof typeof ICONS;

export function SolarIcon({ name, className }: { name: SolarIconName; className?: string }): ReactElement {
	return <span aria-hidden className={cn("inline-block size-4 shrink-0", ICONS[name], className)} />;
}

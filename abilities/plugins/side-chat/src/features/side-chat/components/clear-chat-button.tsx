import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, ButtonGroupItem, Popover, PopoverBubbleContent, PopoverTrigger } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import { SolarIcon } from "../../../shared/components/solar-icon";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

/**
 * Button-group item that clears the thread only after the user confirms. The confirmation
 * uses the host tooltip bubble, in its click-to-open form.
 */
export function ClearChatButton({ disabled, onClear }: { disabled: boolean; onClear: () => void }): ReactElement {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<ButtonGroupItem icon={<SolarIcon name="clear" />} aria-label={t("settings.clear")} title={t("settings.clear")} disabled={disabled} active={open} />
			</PopoverTrigger>
			<PopoverBubbleContent side="bottom" align="end" className="w-60" data-side-chat-confirm="" {...PLUGIN_SCOPE_PROPS}>
				<div className="flex flex-col gap-3 p-3">
					<div className="flex flex-col gap-1">
						<p className="text-[13px] font-medium text-foreground">{t("clear.title")}</p>
						<p className="text-[12px] leading-relaxed text-foreground">{t("clear.body")}</p>
					</div>
					<div className="flex justify-end gap-1.5">
						<Button variant="ghost" size="sm" className="text-foreground" onClick={() => setOpen(false)}>
							{t("clear.cancel")}
						</Button>
						<Button
							variant="destructive"
							size="sm"
							onClick={() => {
								setOpen(false);
								onClear();
							}}
						>
							{t("clear.confirm")}
						</Button>
					</div>
				</div>
			</PopoverBubbleContent>
		</Popover>
	);
}

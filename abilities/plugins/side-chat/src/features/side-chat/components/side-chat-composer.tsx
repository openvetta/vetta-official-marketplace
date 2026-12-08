import { ModelPicker, useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { SideChatSettings } from "../../../domain/side-chat-settings";
import { SolarIcon } from "../../../shared/components/solar-icon";

const MAX_HEIGHT_PX = 160;

export function SideChatComposer({
	pending,
	settings,
	onSettingsChange,
	onSend,
	onStop,
}: {
	pending: boolean;
	settings: SideChatSettings;
	onSettingsChange: (patch: Partial<SideChatSettings>) => void;
	onSend: (text: string) => void;
	onStop: () => void;
}): ReactElement {
	const { t } = useTranslation();
	const [draft, setDraft] = useState("");
	const ref = useRef<HTMLTextAreaElement | null>(null);
	const canSend = !pending && draft.trim().length > 0;

	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		element.style.height = "auto";
		element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT_PX)}px`;
	}, [draft]);

	const send = () => {
		if (!canSend) return;
		onSend(draft);
		setDraft("");
	};

	return (
		<div className="px-3 pt-2 pb-4">
			<div className="flex flex-col rounded-[20px] bg-background shadow-[0_1px_2px_rgb(0_0_0/0.05),0_10px_28px_-12px_rgb(0_0_0/0.22)] transition-shadow focus-within:shadow-[0_1px_2px_rgb(0_0_0/0.06),0_12px_32px_-12px_rgb(0_0_0/0.28)]">
				<div className="px-4 pt-3 pb-1">
					<textarea
						ref={ref}
						rows={1}
						value={draft}
						aria-label={t("composer.label")}
						placeholder={t("composer.placeholder")}
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
								event.preventDefault();
								send();
							}
						}}
						className="block max-h-40 min-h-6 w-full resize-none bg-transparent p-0 text-[13px] leading-6 text-foreground outline-none placeholder:text-muted-foreground/55"
					/>
				</div>
				<div className="flex items-center gap-1.5 px-2 pt-1 pb-2">
					<div className="min-w-0 flex-1">
						<ModelPicker
							variant="inline"
							value={settings.modelKey}
							onChange={(modelKey) => onSettingsChange({ modelKey })}
							reasoning={{ value: settings.reasoning, onChange: (reasoning) => onSettingsChange({ reasoning }) }}
							emptyOption={{ label: t("model.default") }}
							placeholder={t("model.default")}
							ariaLabel={t("model.label")}
							className="max-w-full"
						/>
					</div>
					{canSend ? (
						<span aria-hidden className="flex shrink-0 items-center gap-1 text-[10.5px] text-muted-foreground/70">
							<kbd className="rounded-[5px] bg-muted px-1 py-px font-sans text-[10px] text-muted-foreground shadow-[0_1px_0_rgb(0_0_0/0.08)]">↵</kbd>
							{t("composer.enterHint")}
						</span>
					) : null}
					{pending ? (
						<Button
							variant="secondary"
							size="icon"
							className="rounded-full bg-primary/10 text-primary hover:bg-primary/15"
							aria-label={t("composer.stop")}
							title={t("composer.stop")}
							onClick={onStop}
						>
							<SolarIcon name="stop" className="size-3" />
						</Button>
					) : (
						<Button
							variant="primary"
							size="icon"
							className="rounded-full shadow-sm shadow-primary/30 disabled:shadow-none"
							aria-label={t("composer.send")}
							title={t("composer.send")}
							disabled={!canSend}
							onClick={send}
						>
							<SolarIcon name="send" className="size-3.5" />
						</Button>
					)}
				</div>
			</div>
		</div>
	);
}

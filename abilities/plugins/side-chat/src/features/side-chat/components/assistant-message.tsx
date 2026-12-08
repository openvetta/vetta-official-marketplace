import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, cn } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { SideMessage } from "../../../domain/side-chat-thread";
import { MarkdownText } from "../../../shared/components/markdown-text";
import { SolarIcon } from "../../../shared/components/solar-icon";
import type { SideChatDeps } from "../../../shared/state/side-chat-deps";
import { MessageActionButton } from "./message-action-button";
import { ReplyBadge } from "./reply-badge";

export function AssistantMessage({
	message,
	deps,
	latest,
	onRetry,
}: {
	message: SideMessage;
	deps: SideChatDeps;
	/** The newest reply keeps its actions visible; older ones show them on hover. */
	latest: boolean;
	onRetry: () => void;
}): ReactElement {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	const streaming = message.status === "streaming";
	const hasText = message.text.trim().length > 0;

	const copy = async () => {
		if (!(await deps.copy(message.text))) return;
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1500);
	};

	return (
		<div className="group/reply flex flex-col gap-2" aria-busy={streaming}>
			<ReplyBadge streaming={streaming} />
			{hasText ? (
				<MarkdownText source={message.text} streaming={streaming} onOpenLink={deps.openExternal} />
			) : streaming ? (
				<p className="text-[12px] text-muted-foreground">{t("reply.thinking")}</p>
			) : null}

			{message.status === "error" ? (
				<div className="flex items-start gap-2 rounded-xl bg-destructive/8 px-3 py-2 ring-1 ring-destructive/15 ring-inset text-[12px] text-destructive">
					<SolarIcon name="error" className="mt-px size-3.5" />
					<div className="min-w-0 flex-1">
						<p className="font-medium">{t("reply.failed")}</p>
						{message.error ? <p className="mt-0.5 break-words text-destructive/80">{message.error}</p> : null}
					</div>
					<Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" onClick={onRetry}>
						{t("reply.retry")}
					</Button>
				</div>
			) : null}

			{message.status === "stopped" ? (
				<div className="flex items-center gap-2 text-[11px] text-muted-foreground">
					<span>{t("reply.stopped")}</span>
					<Button variant="ghost" size="xs" onClick={onRetry}>
						{t("reply.retry")}
					</Button>
				</div>
			) : null}

			{message.status === "done" && hasText ? (
				<div
					className={cn(
						"-ml-1 flex items-center gap-0.5 transition-opacity",
						latest ? "opacity-100" : "opacity-0 group-hover/reply:opacity-100 focus-within:opacity-100",
					)}
				>
					<MessageActionButton icon={copied ? "copied" : "copy"} label={copied ? t("reply.copied") : t("reply.copy")} onClick={() => void copy()} />
					<MessageActionButton icon="toMain" label={t("reply.toMain")} onClick={() => deps.store.sendToMain(message.text)} />
				</div>
			) : null}
		</div>
	);
}

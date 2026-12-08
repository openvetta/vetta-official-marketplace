import { useActiveConversation, useTranslation } from "@vetta-org/plugin-sdk";
import { Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { FadeScrollArea } from "../../../shared/components/fade-scroll-area";
import { SolarIcon } from "../../../shared/components/solar-icon";
import type { SideChatDeps } from "../../../shared/state/side-chat-deps";
import { useElementHeight } from "../hooks/use-element-height";
import { useSideChatState } from "../hooks/use-side-chat-state";
import { SideChatComposer } from "./side-chat-composer";
import { SideChatEmpty } from "./side-chat-empty";
import { SideChatHeader } from "./side-chat-header";
import { SideChatMessageList } from "./side-chat-message-list";

/** Matches the header row (h-12). */
const HEADER_HEIGHT = 48;
/** Input box height before the first measurement. */
const COMPOSER_FALLBACK_HEIGHT = 108;

/** Activity-panel tab: a quick Q&A thread about the conversation on screen. */
export function SideChatPanel({ deps }: { deps: SideChatDeps }): ReactElement {
	const { t } = useTranslation();
	const { store } = deps;
	const state = useSideChatState(store);
	const [composerRef, composerHeight] = useElementHeight<HTMLDivElement>(COMPOSER_FALLBACK_HEIGHT);
	const conversation = useActiveConversation();
	// sessionPath survives restarts; the runtime id is the fallback for brand-new sessions.
	const key = conversation.sessionPath ?? conversation.id;
	const mainRunning = conversation.isStreaming;

	if (!state.loaded) {
		return (
			<div className="flex h-full items-center justify-center">
				<Spin size="md" className="text-muted-foreground" label={t("common.loading")} />
			</div>
		);
	}

	if (!key) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
				<SolarIcon name="chat" className="size-6 text-muted-foreground/50" />
				<p className="text-[13px] font-medium text-foreground">{t("noConversation.title")}</p>
				<p className="text-[12px] leading-relaxed text-muted-foreground">{t("noConversation.body")}</p>
			</div>
		);
	}

	const messages = store.thread(key).messages;
	const pending = state.pending.has(key);
	const ask = (text: string) => void store.send(key, text, mainRunning);

	return (
		<div className="relative h-full min-h-0 overflow-hidden">
			{messages.length ? (
				<SideChatMessageList
					messages={messages}
					deps={deps}
					insetTop={HEADER_HEIGHT}
					insetBottom={composerHeight}
					onRetry={(replyId) => void store.retry(key, replyId, mainRunning)}
				/>
			) : (
				<FadeScrollArea insetTop={HEADER_HEIGHT} insetBottom={composerHeight}>
					<SideChatEmpty onAsk={ask} disabled={pending} />
				</FadeScrollArea>
			)}
			<div className="absolute inset-x-0 top-0 z-10">
				<SideChatHeader
					mainRunning={mainRunning}
					depth={state.settings.depth}
					onDepthChange={(depth) => store.updateSettings({ depth })}
					canClear={messages.length > 0}
					onClear={() => store.clear(key)}
				/>
			</div>
			<div ref={composerRef} className="absolute inset-x-0 bottom-0 z-10">
				<SideChatComposer
					pending={pending}
					settings={state.settings}
					onSettingsChange={(patch) => store.updateSettings(patch)}
					onSend={ask}
					onStop={() => store.stop(key)}
				/>
			</div>
		</div>
	);
}

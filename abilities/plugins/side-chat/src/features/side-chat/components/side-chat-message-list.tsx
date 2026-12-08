import type { ReactElement } from "react";
import type { SideMessage } from "../../../domain/side-chat-thread";
import { FadeScrollArea } from "../../../shared/components/fade-scroll-area";
import type { SideChatDeps } from "../../../shared/state/side-chat-deps";
import { useStickToBottom } from "../hooks/use-stick-to-bottom";
import { AssistantMessage } from "./assistant-message";
import { UserMessage } from "./user-message";

export function SideChatMessageList({
	messages,
	deps,
	insetTop,
	insetBottom,
	onRetry,
}: {
	messages: readonly SideMessage[];
	deps: SideChatDeps;
	insetTop: number;
	insetBottom: number;
	onRetry: (replyId: string) => void;
}): ReactElement {
	const last = messages.at(-1);
	// A growing input box also counts as new content: keep the latest line in view.
	const scrollRef = useStickToBottom(`${messages.length}:${last?.text.length ?? 0}:${last?.status ?? ""}:${insetBottom}`);
	const latestReply = messages.findLast((message) => message.role === "assistant")?.id;
	return (
		<FadeScrollArea scrollRef={scrollRef} insetTop={insetTop} insetBottom={insetBottom}>
			<div role="log" aria-live="polite" className="flex flex-col gap-5 px-4">
				{messages.map((message) =>
					message.role === "user" ? (
						<UserMessage key={message.id} text={message.text} />
					) : (
						<AssistantMessage key={message.id} message={message} deps={deps} latest={message.id === latestReply} onRetry={() => onRetry(message.id)} />
					),
				)}
			</div>
		</FadeScrollArea>
	);
}

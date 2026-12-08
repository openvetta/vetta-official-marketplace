import type { ConversationMessage } from "@vetta-org/plugin-sdk";
import type { ContextDepth } from "./side-chat-settings";

/** Keeps the request well inside common context windows while leaving room for the side thread. */
export const TRANSCRIPT_CHAR_BUDGET = 120_000;
export const MESSAGE_CHAR_LIMIT = 8_000;

export interface TranscriptEntry {
	role: "user" | "assistant" | "summary";
	text: string;
	toolNames: string[];
}

export interface MainTranscript {
	entries: TranscriptEntry[];
	/** Earlier turns exist that this transcript leaves out. */
	omittedEarlier: boolean;
}

function clip(text: string): string {
	const trimmed = text.trim();
	if (trimmed.length <= MESSAGE_CHAR_LIMIT) return trimmed;
	// The end of a long reply usually carries the conclusion; keep both ends.
	const head = trimmed.slice(0, MESSAGE_CHAR_LIMIT * 0.6);
	const tail = trimmed.slice(-MESSAGE_CHAR_LIMIT * 0.4);
	return `${head}\n…[${trimmed.length - head.length - tail.length} characters omitted]…\n${tail}`;
}

function toEntry(message: ConversationMessage): TranscriptEntry {
	return {
		role: message.role === "compaction" ? "summary" : message.role,
		text: clip(message.text),
		toolNames: message.toolNames ?? [],
	};
}

/**
 * The slice of the main conversation the side chat may read: the last `depth` user turns
 * (0 = all), led by the most recent compaction summary when older history was compacted,
 * and trimmed from the oldest end to fit the character budget.
 */
export function buildMainTranscript(messages: readonly ConversationMessage[], depth: ContextDepth): MainTranscript {
	let start = 0;
	if (depth > 0) {
		let seen = 0;
		for (let index = messages.length - 1; index >= 0; index--) {
			if (messages[index]?.role !== "user") continue;
			seen++;
			if (seen === depth) {
				start = index;
				break;
			}
		}
	}
	const window = messages.slice(start).filter((message) => message.text.trim() || message.toolNames?.length);
	let summary: ConversationMessage | undefined;
	for (let index = start - 1; index >= 0; index--) {
		if (messages[index]?.role === "compaction") {
			summary = messages[index];
			break;
		}
	}

	const entries = window.map(toEntry);
	let omittedEarlier = start > 0;
	let size = entries.reduce((total, entry) => total + entry.text.length, 0);
	while (entries.length > 1 && size > TRANSCRIPT_CHAR_BUDGET) {
		size -= entries.shift()?.text.length ?? 0;
		omittedEarlier = true;
	}
	if (summary) {
		const entry = toEntry(summary);
		if (size + entry.text.length <= TRANSCRIPT_CHAR_BUDGET) entries.unshift(entry);
	}
	return { entries, omittedEarlier };
}

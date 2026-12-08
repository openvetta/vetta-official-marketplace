import type { ConversationMessage } from "@vetta-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { buildMainTranscript, MESSAGE_CHAR_LIMIT, TRANSCRIPT_CHAR_BUDGET } from "../domain/main-transcript";
import { buildSidePrompt } from "../domain/side-chat-prompt";
import { normalizeSettings } from "../domain/side-chat-settings";
import { normalizeThreads, pruneThreads, MAX_THREADS } from "../domain/side-chat-thread";

let id = 0;
function msg(role: ConversationMessage["role"], text: string, toolNames?: string[]): ConversationMessage {
	id += 1;
	return { id: String(id), role, text, toolNames };
}

function turns(count: number): ConversationMessage[] {
	return Array.from({ length: count }, (_, index) => [msg("user", `question ${index}`), msg("assistant", `answer ${index}`)]).flat();
}

describe("buildMainTranscript", () => {
	it("keeps only the last N user turns and says earlier ones were left out", () => {
		const result = buildMainTranscript(turns(5), 3);
		expect(result.entries.map((entry) => entry.text)).toEqual(["question 2", "answer 2", "question 3", "answer 3", "question 4", "answer 4"]);
		expect(result.omittedEarlier).toBe(true);
	});

	it("leads with the latest compaction summary when older history was compacted", () => {
		const messages = [msg("compaction", "summary of the start"), ...turns(4)];
		const result = buildMainTranscript(messages, 3);
		expect(result.entries[0]).toMatchObject({ role: "summary", text: "summary of the start" });
	});

	it("carries the tool names the agent used", () => {
		const result = buildMainTranscript([msg("user", "fix it"), msg("assistant", "done", ["read", "edit"])], 0);
		expect(result.entries[1]?.toolNames).toEqual(["read", "edit"]);
		expect(result.omittedEarlier).toBe(false);
	});

	it("clips long messages and drops the oldest ones to fit the budget", () => {
		const long = "x".repeat(MESSAGE_CHAR_LIMIT * 2);
		const many = Array.from({ length: 40 }, () => [msg("user", "q"), msg("assistant", long)]).flat();
		const result = buildMainTranscript(many, 0);
		const size = result.entries.reduce((total, entry) => total + entry.text.length, 0);
		expect(size).toBeLessThanOrEqual(TRANSCRIPT_CHAR_BUDGET);
		expect(result.entries.at(-1)?.text).toContain("characters omitted");
		expect(result.omittedEarlier).toBe(true);
	});
});

describe("buildSidePrompt", () => {
	it("puts the main transcript, the side thread and the question in separate sections", () => {
		const prompt = buildSidePrompt({
			transcript: { entries: [{ role: "assistant", text: "Refactoring the parser", toolNames: ["edit"] }], omittedEarlier: false },
			mainRunning: true,
			history: [
				{ id: "1", role: "user", text: "earlier side question", status: "done", createdAt: 1 },
				{ id: "2", role: "assistant", text: "", status: "error", createdAt: 2, error: "boom" },
			],
			question: "why the parser?",
		});
		expect(prompt).toContain("The main agent is working right now.");
		expect(prompt).toContain("[Agent (tools used: edit)]\nRefactoring the parser");
		expect(prompt).toContain("[User]\nearlier side question");
		expect(prompt).not.toContain("boom");
		expect(prompt.trim().endsWith("<side_question>\nwhy the parser?\n</side_question>")).toBe(true);
	});
});

describe("persisted data", () => {
	it("falls back to defaults for unknown settings", () => {
		expect(normalizeSettings({ depth: 7, modelKey: "" })).toEqual({ modelKey: null, reasoning: undefined, depth: 10 });
		expect(normalizeSettings({ depth: 0, modelKey: "a/b", reasoning: "high" })).toEqual({ modelKey: "a/b", reasoning: "high", depth: 0 });
	});

	it("never restores a reply as still streaming", () => {
		const threads = normalizeThreads({ s: { updatedAt: 1, messages: [{ id: "1", role: "assistant", text: "half", status: "streaming", createdAt: 1 }, { bad: true }] } });
		expect(threads.s?.messages).toEqual([{ id: "1", role: "assistant", text: "half", status: "stopped", createdAt: 1 }]);
	});

	it("keeps only the newest threads", () => {
		const threads = Object.fromEntries(
			Array.from({ length: MAX_THREADS + 5 }, (_, index) => [`t${index}`, { updatedAt: index, messages: [{ id: "1", role: "user" as const, text: "q", status: "done" as const, createdAt: 1 }] }]),
		);
		const kept = pruneThreads(threads);
		expect(Object.keys(kept)).toHaveLength(MAX_THREADS);
		expect(kept.t0).toBeUndefined();
	});
});

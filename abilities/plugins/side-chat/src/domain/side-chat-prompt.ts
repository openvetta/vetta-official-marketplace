import type { MainTranscript } from "./main-transcript";
import type { SideMessage } from "./side-chat-thread";

/** Earlier side-chat turns sent with each question. */
export const SIDE_HISTORY_LIMIT = 12;

export const SIDE_CHAT_SYSTEM_PROMPT = `You are Side Chat, a quick Q&A companion running next to a main Vetta agent session. The user asks you side questions so they do not have to interrupt the main agent.

What you can see:
- The text of the main conversation: the user's messages, the agent's replies, and the names of tools the agent used.
- You cannot see tool inputs or outputs, file contents, or command results, and you cannot run tools or change anything.

How to answer:
- Answer briefly and directly from the transcript. Lead with the answer.
- If the answer depends on something you cannot see, say so plainly and suggest what to check or what to ask the main agent.
- Never claim to have done, run or verified anything.
- The main agent may still be working, so the transcript can stop mid-task.
- Reply in the language of the user's latest question.`;

function speaker(role: "user" | "assistant" | "summary"): string {
	if (role === "user") return "User";
	if (role === "summary") return "Summary of earlier conversation";
	return "Agent";
}

export function buildSidePrompt(input: {
	transcript: MainTranscript;
	mainRunning: boolean;
	history: readonly SideMessage[];
	question: string;
}): string {
	const { transcript, mainRunning, history, question } = input;
	const main = transcript.entries.length
		? transcript.entries
				.map((entry) => {
					const tools = entry.toolNames.length ? ` (tools used: ${entry.toolNames.join(", ")})` : "";
					return `[${speaker(entry.role)}${tools}]\n${entry.text || "(no text)"}`;
				})
				.join("\n\n")
		: "(The main conversation has no messages yet.)";
	const status = mainRunning ? "The main agent is working right now." : "The main agent is idle.";
	const omitted = transcript.omittedEarlier ? "\nEarlier turns are not included." : "";

	const side = history
		.filter((message) => message.status !== "error" && message.text.trim())
		.slice(-SIDE_HISTORY_LIMIT)
		.map((message) => `[${message.role === "user" ? "User" : "Side Chat"}]\n${message.text.trim()}`)
		.join("\n\n");

	return [
		`<main_conversation>\n${status}${omitted}\n\n${main}\n</main_conversation>`,
		side ? `<side_chat_so_far>\n${side}\n</side_chat_so_far>` : "",
		`<side_question>\n${question.trim()}\n</side_question>`,
	]
		.filter(Boolean)
		.join("\n\n");
}

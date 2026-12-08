export type SideMessageStatus = "streaming" | "done" | "stopped" | "error";

export interface SideMessage {
	id: string;
	role: "user" | "assistant";
	text: string;
	status: SideMessageStatus;
	createdAt: number;
	/** Model that answered (assistant only). */
	modelKey?: string;
	error?: string;
}

export interface SideThread {
	messages: SideMessage[];
	updatedAt: number;
}

export const MAX_THREADS = 50;
export const MAX_MESSAGES_PER_THREAD = 100;

function isSideMessage(value: unknown): value is SideMessage {
	if (!value || typeof value !== "object") return false;
	const message = value as Record<string, unknown>;
	return (
		typeof message.id === "string" &&
		(message.role === "user" || message.role === "assistant") &&
		typeof message.text === "string" &&
		typeof message.createdAt === "number"
	);
}

/** Threads read from disk: drop malformed entries, and never resurrect an in-flight reply. */
export function normalizeThreads(raw: unknown): Record<string, SideThread> {
	const threads: Record<string, SideThread> = {};
	if (!raw || typeof raw !== "object") return threads;
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (!value || typeof value !== "object") continue;
		const thread = value as Record<string, unknown>;
		if (!Array.isArray(thread.messages)) continue;
		const messages = thread.messages.filter(isSideMessage).map((message) => ({
			...message,
			status: message.status === "streaming" ? ("stopped" as const) : (message.status ?? "done"),
		}));
		if (messages.length) threads[key] = { messages, updatedAt: typeof thread.updatedAt === "number" ? thread.updatedAt : 0 };
	}
	return threads;
}

/** Keeps the newest threads and the tail of each, so the file stays small. */
export function pruneThreads(threads: Record<string, SideThread>): Record<string, SideThread> {
	const kept = Object.entries(threads)
		.filter(([, thread]) => thread.messages.length > 0)
		.sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
		.slice(0, MAX_THREADS)
		.map(([key, thread]) => [key, { ...thread, messages: thread.messages.slice(-MAX_MESSAGES_PER_THREAD) }] as const);
	return Object.fromEntries(kept);
}

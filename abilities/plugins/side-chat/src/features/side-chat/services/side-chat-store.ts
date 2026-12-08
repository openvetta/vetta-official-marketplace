import type { ConversationMessage, PluginAiCompleteRequest, PluginAiCompleteResult, PluginAiStreamOptions, PluginNotifyOptions } from "@vetta-org/plugin-sdk";
import { buildMainTranscript } from "../../../domain/main-transcript";
import { buildSidePrompt, SIDE_CHAT_SYSTEM_PROMPT } from "../../../domain/side-chat-prompt";
import { DEFAULT_SETTINGS, normalizeSettings, type SideChatSettings } from "../../../domain/side-chat-settings";
import { normalizeThreads, pruneThreads, type SideMessage, type SideThread } from "../../../domain/side-chat-thread";

const SETTINGS_FILE = "settings.json";
const THREADS_FILE = "threads.json";
const MAX_OUTPUT_TOKENS = 2048;

export interface TextStorage {
	readFile(path: string, encoding: "utf8"): Promise<string | null>;
	writeFile(path: string, data: string, encoding: "utf8"): Promise<unknown>;
}

/** The host capabilities the side chat needs; injected so the store is testable. */
export interface SideChatHost {
	stream(request: PluginAiCompleteRequest, options: PluginAiStreamOptions): Promise<PluginAiCompleteResult>;
	getMainMessages(): readonly ConversationMessage[];
	storage: TextStorage;
	notify(options: PluginNotifyOptions): void;
	insertText(text: string): void;
	t(key: string, params?: Record<string, string | number>): string;
}

export interface SideChatState {
	loaded: boolean;
	settings: SideChatSettings;
	threads: Record<string, SideThread>;
	/** Thread keys with a reply in flight. */
	pending: ReadonlySet<string>;
}

const EMPTY_THREAD: SideThread = { messages: [], updatedAt: 0 };

let sequence = 0;
function nextId(): string {
	sequence += 1;
	return `${Date.now().toString(36)}-${sequence}`;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class SideChatStore {
	private state: SideChatState = { loaded: false, settings: { ...DEFAULT_SETTINGS }, threads: {}, pending: new Set() };
	private readonly listeners = new Set<() => void>();
	private readonly controllers = new Map<string, AbortController>();
	private writes: Promise<unknown> = Promise.resolve();

	constructor(private readonly host: SideChatHost) {}

	readonly subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	readonly getState = (): SideChatState => this.state;

	thread(key: string | null): SideThread {
		return (key && this.state.threads[key]) || EMPTY_THREAD;
	}

	async load(): Promise<void> {
		const [settings, threads] = await Promise.all([this.readJson(SETTINGS_FILE), this.readJson(THREADS_FILE)]);
		this.set({ loaded: true, settings: normalizeSettings(settings), threads: normalizeThreads(threads) });
	}

	updateSettings(patch: Partial<SideChatSettings>): void {
		this.set({ settings: { ...this.state.settings, ...patch } });
		this.persist(SETTINGS_FILE, this.state.settings);
	}

	/** Ask a side question about the conversation identified by `key`. Resolves when the reply settles. */
	async send(key: string, question: string, mainRunning: boolean): Promise<void> {
		const text = question.trim();
		if (!text || this.state.pending.has(key)) return;
		const history = this.thread(key).messages;
		const { settings } = this.state;
		const user: SideMessage = { id: nextId(), role: "user", text, status: "done", createdAt: Date.now() };
		const reply: SideMessage = { id: nextId(), role: "assistant", text: "", status: "streaming", createdAt: Date.now() };
		this.writeThread(key, [...history, user, reply]);
		this.setPending(key, true);

		const controller = new AbortController();
		this.controllers.set(key, controller);
		try {
			const transcript = buildMainTranscript(this.host.getMainMessages(), settings.depth);
			const result = await this.host.stream(
				{
					modelKey: settings.modelKey ?? undefined,
					reasoning: settings.reasoning,
					systemPrompt: SIDE_CHAT_SYSTEM_PROMPT,
					prompt: buildSidePrompt({ transcript, mainRunning, history, question: text }),
					maxTokens: MAX_OUTPUT_TOKENS,
				},
				{
					signal: controller.signal,
					onTextDelta: ({ text: partial }) => this.patchMessage(key, reply.id, { text: partial }),
				},
			);
			this.patchMessage(key, reply.id, { text: result.text, status: "done", modelKey: result.modelKey });
		} catch (error) {
			if (controller.signal.aborted) {
				this.patchMessage(key, reply.id, { status: "stopped" });
			} else {
				this.patchMessage(key, reply.id, { status: "error", error: errorText(error) });
				this.host.notify({ message: this.host.t("error.reply"), error });
			}
		} finally {
			this.controllers.delete(key);
			this.setPending(key, false);
			this.persistThreads();
		}
	}

	stop(key: string): void {
		this.controllers.get(key)?.abort();
	}

	/** Re-asks the question that produced a failed or stopped reply. */
	async retry(key: string, replyId: string, mainRunning: boolean): Promise<void> {
		const messages = this.thread(key).messages;
		const index = messages.findIndex((message) => message.id === replyId);
		const question = messages[index - 1];
		if (index < 1 || question?.role !== "user") return;
		this.writeThread(key, messages.slice(0, index - 1));
		await this.send(key, question.text, mainRunning);
	}

	clear(key: string): void {
		this.stop(key);
		const threads = { ...this.state.threads };
		delete threads[key];
		this.set({ threads });
		this.persistThreads();
	}

	/** Puts text into the main conversation's input bar; the user decides whether to send it. */
	sendToMain(text: string): void {
		this.host.insertText(text);
	}

	dispose(): void {
		for (const controller of this.controllers.values()) controller.abort();
		this.listeners.clear();
	}

	private set(patch: Partial<SideChatState>): void {
		this.state = { ...this.state, ...patch };
		for (const listener of this.listeners) listener();
	}

	private setPending(key: string, on: boolean): void {
		const pending = new Set(this.state.pending);
		if (on) pending.add(key);
		else pending.delete(key);
		this.set({ pending });
	}

	private writeThread(key: string, messages: SideMessage[]): void {
		this.set({ threads: { ...this.state.threads, [key]: { messages, updatedAt: Date.now() } } });
	}

	private patchMessage(key: string, id: string, patch: Partial<SideMessage>): void {
		const messages = this.thread(key).messages.map((message) => (message.id === id ? { ...message, ...patch } : message));
		this.writeThread(key, messages);
	}

	private persistThreads(): void {
		this.persist(THREADS_FILE, pruneThreads(this.state.threads));
	}

	private persist(path: string, value: unknown): void {
		const data = JSON.stringify(value);
		this.writes = this.writes
			.then(() => this.host.storage.writeFile(path, data, "utf8"))
			.catch((error: unknown) => this.host.notify({ message: this.host.t("error.save"), error }));
	}

	private async readJson(path: string): Promise<unknown> {
		const text = await this.host.storage.readFile(path, "utf8");
		if (!text) return null;
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return null;
		}
	}
}

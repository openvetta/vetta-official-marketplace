/** How many recent main-conversation turns the side chat reads. 0 means "as much as fits". */
export const CONTEXT_DEPTHS = [3, 10, 30, 0] as const;
export type ContextDepth = (typeof CONTEXT_DEPTHS)[number];

export interface SideChatSettings {
	/** `provider/model`; null follows the user's default model. */
	modelKey: string | null;
	reasoning: string | undefined;
	depth: ContextDepth;
}

export const DEFAULT_SETTINGS: SideChatSettings = { modelKey: null, reasoning: undefined, depth: 10 };

/** Settings come from disk and may predate the current shape; keep what is valid, default the rest. */
export function normalizeSettings(raw: unknown): SideChatSettings {
	if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
	const value = raw as Record<string, unknown>;
	const depth = CONTEXT_DEPTHS.find((option) => option === value.depth) ?? DEFAULT_SETTINGS.depth;
	return {
		modelKey: typeof value.modelKey === "string" && value.modelKey ? value.modelKey : null,
		reasoning: typeof value.reasoning === "string" && value.reasoning ? value.reasoning : undefined,
		depth,
	};
}

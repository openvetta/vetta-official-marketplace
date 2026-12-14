import { buildSummaryPrompt, parseSummary, shouldSummarize, SUMMARY_SYSTEM_PROMPT } from "../domain/session-summary";
import type { Exchange } from "../domain/session-tracker";
import type { AiDeps } from "./auto-extractor";

/**
 * Writes a short end-of-session entry to the daily log. Never throws; returns whether an entry was written.
 * Deliberately has no timeout: the session's exchanges are already gone from the tracker and nothing
 * waits on this call, so giving up early would only discard a summary that is still on its way.
 */
export async function summarizeSession(deps: AiDeps, cwd: string, exchanges: readonly Exchange[]): Promise<boolean> {
    const { services } = deps;
    await services.loadAll();
    const settings = services.memories.getSettings();
    if (!settings.enabled || !settings.sessionSummary || !shouldSummarize(exchanges)) return false;
    try {
        const result = await deps.complete({
            ...(settings.modelKey ? { modelKey: settings.modelKey } : {}),
            systemPrompt: SUMMARY_SYSTEM_PROMPT,
            prompt: buildSummaryPrompt(exchanges),
            temperature: 0.2,
            maxTokens: 400,
        });
        const text = parseSummary(result.text);
        if (!text) return false;
        await services.daily.append(text, { kind: "summary", cwd });
        return true;
    } catch (error) {
        deps.onError("Session summary was not saved", error);
        return false;
    }
}

import type { ConversationScenario } from "@vetta-org/plugin-sdk";

/**
 * Conversation scenarios where memory is active. Tools, hooks and the prompt
 * provider share this list so the injected instructions never mention tools
 * the host filtered out. `im-claw` is intentionally excluded.
 */
export const MEMORY_SCENARIOS = ["conversation", "project", "automation"] as const satisfies readonly ConversationScenario[];

export function isMemoryScenario(scenario: ConversationScenario): boolean {
    return (MEMORY_SCENARIOS as readonly ConversationScenario[]).includes(scenario);
}

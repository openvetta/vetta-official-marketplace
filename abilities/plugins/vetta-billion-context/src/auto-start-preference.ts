import type { PluginContext } from "@vetta-org/plugin-sdk";

const SETTINGS_FILE = "settings.json";

type Settings = { schemaVersion: 1; autoStart: boolean };

/**
 * Whether the service may come back by itself when Vetta starts. Pressing Stop
 * turns it off; pressing Start, or switching a provider on, turns it back on.
 */
export async function loadAutoStart(context: PluginContext): Promise<boolean> {
  const raw = await context.storage.readFile(SETTINGS_FILE, "utf8");
  if (raw === null) return true;
  const parsed = JSON.parse(raw) as Partial<Settings>;
  return parsed.autoStart !== false;
}

export async function saveAutoStart(context: PluginContext, autoStart: boolean): Promise<void> {
  const settings: Settings = { schemaVersion: 1, autoStart };
  await context.storage.writeFile(SETTINGS_FILE, JSON.stringify(settings), "utf8");
}

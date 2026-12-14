import type { PluginContext } from "@vetta-org/plugin-sdk";
import { parseUpstreamFile, serializeUpstreamFile, type Upstream } from "./domain/upstream";

const UPSTREAMS_FILE = "upstreams.json";
const SETTINGS_FILE = "settings.json";

type Settings = { schemaVersion: 1; autoStart: boolean };

/** API keys live in the host credential vault; everything else is plugin storage. */
export function keySecretName(upstreamId: string): string {
  return `upstream-key-${upstreamId}`;
}

export async function loadUpstreams(context: PluginContext): Promise<Upstream[]> {
  return parseUpstreamFile(await context.storage.readFile(UPSTREAMS_FILE, "utf8"));
}

export async function saveUpstreams(context: PluginContext, upstreams: readonly Upstream[]): Promise<void> {
  await context.storage.writeFile(UPSTREAMS_FILE, serializeUpstreamFile(upstreams), "utf8");
}

export async function loadKeys(context: PluginContext, upstreams: readonly Upstream[]): Promise<Map<string, string>> {
  const keys = new Map<string, string>();
  for (const upstream of upstreams) {
    const key = await context.secrets.get(keySecretName(upstream.id));
    if (key) keys.set(upstream.id, key);
  }
  return keys;
}

export async function saveKey(context: PluginContext, upstreamId: string, key: string): Promise<void> {
  await context.secrets.set(keySecretName(upstreamId), key);
}

export async function deleteKey(context: PluginContext, upstreamId: string): Promise<void> {
  await context.secrets.delete(keySecretName(upstreamId));
}

/** Whether the service should come back by itself; an explicit Stop turns it off. */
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

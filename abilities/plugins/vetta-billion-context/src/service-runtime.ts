import type { PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import manifest from "../plugin.json";
import { SERVICE_ID } from "./constants";
import { buildProxyConfig, PROXY_CONFIG_PATH, serializeProxyConfig } from "./domain/proxy-config";
import type { PluginGatewayProvider } from "./gateway-contract";
import { bundledArchiveUrl, bundleUrl } from "./package-location";

const SERVICE = manifest.providers.services[0]!;
const PLATFORMS: Record<string, { artifacts: ReadonlyArray<{ sha256: string; destination: string }> }> =
  SERVICE.runtime.platforms;
const CONFIG_RELOAD_PATH = "/__bili/config/reload";

function platformArtifact(tag: string): { sha256: string; destination: string } {
  const artifact = PLATFORMS[tag]?.artifacts[0];
  if (!artifact) throw new Error(`Unsupported platform: ${tag}`);
  return artifact;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The service archive ships inside this plugin's own package, so installing it
 * needs no network. The digest is checked here first, and the host checks it
 * again against plugin.json before unpacking.
 */
async function readBundledArchive(expectedSha256: string): Promise<string> {
  const response = await fetch(bundledArchiveUrl(bundleUrl));
  if (!response.ok) throw new Error(`Bundled service archive unavailable: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if ((await sha256Hex(bytes)) !== expectedSha256) throw new Error("Bundled service archive checksum mismatch");
  return toBase64(bytes);
}

async function writeProxyConfig(context: PluginContext, config: string): Promise<void> {
  const current = await context.services.readDataFile(SERVICE_ID, PROXY_CONFIG_PATH, "utf8");
  if (current !== config) await context.services.writeDataFile(SERVICE_ID, PROXY_CONFIG_PATH, config, "utf8");
}

/**
 * Keeps the proxy's model windows equal to the providers Vetta can route.
 *
 * The proxy reads its config when it starts, and re-reads it in place on
 * `POST /__bili/config/reload`: same process, same port, requests in flight are
 * untouched. So a running proxy is never restarted for a config change. The
 * returned function remembers the text the running proxy last loaded, which
 * makes it free to call when nothing changed and makes a failed reload retry.
 */
export function createProxyConfigSync(context: PluginContext): (providers: readonly PluginGatewayProvider[]) => Promise<void> {
  let loaded: string | undefined;
  return async (providers) => {
    const config = serializeProxyConfig(buildProxyConfig(providers));
    if (config === loaded) return;
    const status = await context.services.getStatus(SERVICE_ID);
    if (!status.installed) return;
    await writeProxyConfig(context, config);
    if (status.phase !== "ready") return;
    const response = await context.services.request(SERVICE_ID, { path: CONFIG_RELOAD_PATH, method: "POST", responseType: "text" });
    if (!response.ok) throw new Error(`The service did not reload its settings: HTTP ${response.status}`);
    loaded = config;
  };
}

async function install(context: PluginContext): Promise<PluginServiceStatus> {
  const { tag } = await context.services.getPlatform();
  const artifact = platformArtifact(tag);
  const data = await readBundledArchive(artifact.sha256);
  const status = await context.services.install(SERVICE_ID, [{ destination: artifact.destination, data }]);
  if (!status.installed) throw new Error(status.message ?? "Service installation failed");
  return status;
}

let starting: Promise<PluginServiceStatus> | undefined;

/** Installs when missing, writes the current proxy config, then starts. Concurrent callers share one run. */
export function ensureServiceStarted(context: PluginContext, providers: readonly PluginGatewayProvider[]): Promise<PluginServiceStatus> {
  if (starting) return starting;
  starting = (async () => {
    let status = await context.services.getStatus(SERVICE_ID);
    if (status.phase === "ready" || status.phase === "starting") return status;
    if (!status.installed) status = await install(context);
    await writeProxyConfig(context, serializeProxyConfig(buildProxyConfig(providers)));
    return context.services.start(SERVICE_ID);
  })().finally(() => {
    starting = undefined;
  });
  return starting;
}

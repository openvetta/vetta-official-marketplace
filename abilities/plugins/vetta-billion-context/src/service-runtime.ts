import type { PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import manifest from "../plugin.json";
import { SERVICE_ID } from "./constants";
import { buildProxyConfig, PROXY_CONFIG_PATH, serializeProxyConfig } from "./domain/proxy-config";
import type { Upstream } from "./domain/upstream";
import { bundledArchiveUrl, bundleUrl } from "./package-location";

const SERVICE = manifest.providers.services[0]!;
const PLATFORMS: Record<string, { artifacts: ReadonlyArray<{ sha256: string; destination: string }> }> =
  SERVICE.runtime.platforms;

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

/** Writes the proxy config into the service data directory; true when the file changed. */
export async function writeProxyConfig(context: PluginContext, upstreams: readonly Upstream[]): Promise<boolean> {
  const next = serializeProxyConfig(buildProxyConfig(upstreams));
  const current = await context.services.readDataFile(SERVICE_ID, PROXY_CONFIG_PATH, "utf8");
  if (current === next) return false;
  await context.services.writeDataFile(SERVICE_ID, PROXY_CONFIG_PATH, next, "utf8");
  return true;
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
export function ensureServiceStarted(context: PluginContext, upstreams: readonly Upstream[]): Promise<PluginServiceStatus> {
  if (starting) return starting;
  starting = (async () => {
    let status = await context.services.getStatus(SERVICE_ID);
    if (status.phase === "ready" || status.phase === "starting") return status;
    if (!status.installed) status = await install(context);
    await writeProxyConfig(context, upstreams);
    return context.services.start(SERVICE_ID);
  })().finally(() => {
    starting = undefined;
  });
  return starting;
}

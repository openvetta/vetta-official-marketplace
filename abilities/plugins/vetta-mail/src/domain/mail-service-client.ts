import type { PluginContext, PluginServiceStatus } from "@vetta-org/plugin-sdk";
import type { MailAccountConfig, MailConnectionTest, MailFailure, MailFolder, MailMessage, MailSearchRequest, MailSearchResult, MailSendResult, MailUpdates, OutgoingMail } from "../../service/src/contract";
import manifest from "../../plugin.json";
import { SERVICE_BUNDLE, SERVICE_CREDENTIAL_ID, SERVICE_ID } from "../constants";

const PLATFORMS: Record<string, { artifacts: ReadonlyArray<{ destination: string }> }> = manifest.providers.services[0]!.runtime.platforms;
/** Signing in, searching a large mailbox and downloading a long message can each take a while. */
const REQUEST_TIMEOUT_MS = 90_000;

export class MailRequestError extends Error {
  constructor(readonly failure: MailFailure) {
    super(failure.message);
    this.name = "MailRequestError";
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

/** The bundle sits next to this script in dist/assets, wherever the host serves the package from. */
async function readBundle(loadedFrom: string): Promise<string> {
  const dist = loadedFrom.lastIndexOf("/dist/");
  if (dist < 0) throw new Error(`Cannot locate the plugin package from ${loadedFrom}`);
  const response = await fetch(`${loadedFrom.slice(0, dist)}/dist/assets/${SERVICE_BUNDLE}`);
  if (!response.ok) throw new Error(`The mail service is missing from the plugin package: HTTP ${response.status}`);
  return toBase64(new Uint8Array(await response.arrayBuffer()));
}

/** Starts the local mail service and talks to it. */
export class MailServiceClient {
  private starting: Promise<PluginServiceStatus> | undefined;

  constructor(private readonly services: PluginContext["services"], private readonly loadedFrom: string) {}

  /** Installs the bundled service when needed and starts it. Concurrent callers share one run. */
  ensureStarted(): Promise<PluginServiceStatus> {
    this.starting ??= this.start().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  stop(): Promise<PluginServiceStatus> {
    return this.services.stop(SERVICE_ID);
  }

  configure(accounts: MailAccountConfig[]): Promise<void> {
    return this.request("PUT", "/accounts", { accounts });
  }

  test(account: MailAccountConfig): Promise<MailConnectionTest> {
    return this.request("POST", "/test", account);
  }

  /** The current state, or with `seen` whatever is newer than it, waiting up to `waitMs` for that to exist. */
  updates(seen?: Pick<MailUpdates, "cursor" | "revision">, waitMs = 0): Promise<MailUpdates> {
    return this.request("GET", seen ? `/updates?after=${seen.cursor}&revision=${seen.revision}&wait=${waitMs}` : "/updates");
  }

  async folders(accountId: string): Promise<MailFolder[]> {
    return (await this.request<{ folders: MailFolder[] }>("POST", "/folders", { accountId })).folders;
  }

  search(request: MailSearchRequest): Promise<MailSearchResult> {
    return this.request("POST", "/search", request);
  }

  read(id: string): Promise<MailMessage> {
    return this.request("POST", "/message", { id });
  }

  send(accountId: string, mail: OutgoingMail): Promise<MailSendResult> {
    return this.request("POST", "/send", { accountId, mail });
  }

  private async start(): Promise<PluginServiceStatus> {
    let status = await this.services.getStatus(SERVICE_ID);
    if (status.phase === "ready") return status;
    if (!status.installed) {
      // After an update the previous version may still be running, and Vetta will not install over it.
      await this.services.stop(SERVICE_ID);
      const { tag } = await this.services.getPlatform();
      const destination = PLATFORMS[tag]?.artifacts[0]?.destination;
      if (!destination) throw new Error(`Unsupported platform: ${tag}`);
      status = await this.services.install(SERVICE_ID, [{ destination, data: await readBundle(this.loadedFrom) }]);
      if (!status.installed) throw new Error(status.message ?? "The mail service could not be installed");
    }
    status = await this.services.start(SERVICE_ID);
    if (status.phase !== "ready") throw new Error(status.message ?? `The mail service did not start (${status.phase})`);
    return status;
  }

  private async request<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
    const response = await this.services.request<T | { error: MailFailure }>(SERVICE_ID, {
      path, method, body, credentialId: SERVICE_CREDENTIAL_ID, timeoutMs: REQUEST_TIMEOUT_MS
    });
    if (!response.ok) throw new MailRequestError((response.body as { error?: MailFailure }).error ?? { code: "unknown", message: `HTTP ${response.status}` });
    return response.body as T;
  }
}

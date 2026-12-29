import type { PluginConnectionClient } from "@vetta-org/plugin-sdk";

const MAX_FILE_BYTES = 64 * 1024;

export class CredentialsError extends Error {
  constructor(readonly reason: "unreadable" | "wrong_type") {
    super(`Not a usable Google credentials file: ${reason}`);
    this.name = "CredentialsError";
  }
}

/** Takes the client out of the JSON file Google offers for download. */
export function parseCredentials(text: string): PluginConnectionClient {
  let file: Record<string, { client_id?: unknown; client_secret?: unknown } | undefined> | null;
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new CredentialsError("unreadable");
  }
  // Clients for websites and service accounts come in similar files, but cannot sign in from a desktop app.
  if (file?.web || (file as { type?: unknown } | null)?.type === "service_account") throw new CredentialsError("wrong_type");
  const { client_id: clientId, client_secret: clientSecret } = file?.installed ?? {};
  if (typeof clientId !== "string" || !clientId.endsWith(".apps.googleusercontent.com") || typeof clientSecret !== "string" || !clientSecret) throw new CredentialsError("unreadable");
  return { clientId, clientSecret };
}

export async function readCredentials(file: File): Promise<PluginConnectionClient> {
  if (file.size > MAX_FILE_BYTES) throw new CredentialsError("unreadable");
  return parseCredentials(await file.text());
}

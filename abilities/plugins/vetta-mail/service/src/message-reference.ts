import { MailServiceError } from "./failures";

export interface MessageReference {
  accountId: string;
  folder: string;
  uidValidity: string;
  uid: number;
}

export function encodeReference(reference: MessageReference): string {
  return Buffer.from(JSON.stringify([reference.accountId, reference.folder, reference.uidValidity, reference.uid])).toString("base64url");
}

export function decodeReference(id: string): MessageReference {
  try {
    const parts: unknown = JSON.parse(Buffer.from(id, "base64url").toString("utf8"));
    if (Array.isArray(parts) && parts.length === 4) {
      const [accountId, folder, uidValidity, uid] = parts as unknown[];
      if (typeof accountId === "string" && typeof folder === "string" && typeof uidValidity === "string" && Number.isSafeInteger(uid) && (uid as number) > 0) {
        return { accountId, folder, uidValidity, uid: uid as number };
      }
    }
  } catch {
    // Reported below: a reference that does not decode is the caller's mistake, whatever broke.
  }
  throw new MailServiceError("invalid_request", "Unknown message id. Use an id returned by a search.");
}

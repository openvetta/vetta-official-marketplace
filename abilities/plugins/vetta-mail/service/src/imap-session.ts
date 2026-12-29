import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageStructureObject, type SearchObject } from "imapflow";
import { simpleParser, type Attachment } from "mailparser";
import type { MailAccountConfig, MailAddress, MailFolder, MailMessage, MailSearchRequest, MailSearchResult, MailSummary } from "./contract";
import { MailServiceError } from "./failures";
import { encodeReference, type MessageReference } from "./message-reference";
import { allowInsecure, overWorkingRoute } from "./routes";

const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_CHARS = 40_000;
const MAX_HTML_CHARS = 8 * 1024 * 1024;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const ROLES: Record<string, MailFolder["role"]> = {
  "\\Inbox": "inbox", "\\Sent": "sent", "\\Drafts": "drafts", "\\Trash": "trash", "\\Junk": "junk", "\\Archive": "archive", "\\All": "all"
};

export async function openImap(account: MailAccountConfig, options: { maxIdleTime?: number } = {}): Promise<ImapFlow> {
  return overWorkingRoute(account, async (proxy) => {
    const client = new ImapFlow({
      host: account.imap.host,
      port: account.imap.port,
      secure: account.imap.secure,
      ...(account.imap.secure || allowInsecure ? {} : { doSTARTTLS: true }),
      auth: { user: account.username, pass: account.password },
      // NetEase refuses to open a mailbox for clients that do not introduce themselves.
      clientInfo: { name: "Vetta Mail", vendor: "Vetta" },
      logger: false,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      ...(proxy ? { proxy } : {}),
      ...(options.maxIdleTime ? { maxIdleTime: options.maxIdleTime } : {}),
      ...(allowInsecure ? { tls: { rejectUnauthorized: false } } : {})
    });
    // Without a listener a dropped socket would end the process. The pending call reports the failure.
    client.on("error", () => undefined);
    try {
      await client.connect();
      return client;
    } catch (error) {
      client.close();
      throw error;
    }
  });
}

function addresses(list: ReadonlyArray<{ name?: string | undefined; address?: string | undefined }> | undefined): MailAddress[] {
  return (list ?? []).flatMap(({ name, address }) => (address ? [{ address, ...(name ? { name } : {}) }] : []));
}

function hasAttachment(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  return node.disposition?.toLowerCase() === "attachment" || (node.childNodes ?? []).some(hasAttachment);
}

export function toSummary(message: FetchMessageObject, reference: Omit<MessageReference, "uid">): MailSummary {
  const { envelope } = message;
  const date = envelope?.date ? new Date(envelope.date) : null;
  return {
    id: encodeReference({ ...reference, uid: message.uid }),
    accountId: reference.accountId,
    folder: reference.folder,
    from: addresses(envelope?.from),
    to: addresses(envelope?.to),
    subject: envelope?.subject ?? "",
    date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
    unread: !message.flags?.has("\\Seen"),
    hasAttachments: hasAttachment(message.bodyStructure)
  };
}

export const SUMMARY_FIELDS = { uid: true, envelope: true, flags: true, bodyStructure: true } as const;

function toFolder(entry: ListResponse): MailFolder {
  const role = entry.path.toUpperCase() === "INBOX" ? "inbox" : ROLES[entry.specialUse ?? ""];
  return { path: entry.path, name: entry.name, ...(role ? { role } : {}) };
}

export async function listFolders(client: ImapFlow): Promise<MailFolder[]> {
  const entries = await client.list();
  return entries.filter((entry) => !entry.flags.has("\\Noselect") && !entry.flags.has("\\NonExistent")).map(toFolder);
}

async function resolveFolder(client: ImapFlow, requested: string | undefined): Promise<string> {
  if (!requested || requested.toLowerCase() === "inbox") return "INBOX";
  const folders = await listFolders(client);
  const match = folders.find((folder) => folder.path === requested) ?? folders.find((folder) => folder.role === requested.toLowerCase());
  if (match) return match.path;
  // Only Gmail has a folder that holds everything; elsewhere the inbox is the closest thing.
  if (requested.toLowerCase() === "all") return "INBOX";
  throw new MailServiceError("not_found", `No folder named "${requested}".`);
}

function toDate(value: string, name: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new MailServiceError("invalid_request", `${name} is not a date: ${value}`);
  return date;
}

function toCriteria(client: ImapFlow, request: MailSearchRequest): SearchObject {
  const criteria: SearchObject = {};
  const query = request.query?.trim();
  if (query && client.capabilities.has("X-GM-EXT-1")) criteria.gmraw = query;
  else if (query) criteria.text = query;
  if (request.from) criteria.from = request.from;
  if (request.to) criteria.to = request.to;
  if (request.subject) criteria.subject = request.subject;
  if (request.since) criteria.since = toDate(request.since, "since");
  if (request.before) criteria.before = toDate(request.before, "before");
  if (request.unread !== undefined) criteria.seen = !request.unread;
  if (Object.keys(criteria).length === 0) criteria.all = true;
  return criteria;
}

export async function searchMessages(client: ImapFlow, request: MailSearchRequest): Promise<MailSearchResult> {
  const folder = await resolveFolder(client, request.folder);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(request.limit ?? DEFAULT_LIMIT)));
  const lock = await client.getMailboxLock(folder, { readOnly: true });
  try {
    const found = await client.search(toCriteria(client, request), { uid: true });
    if (!found) throw new MailServiceError("unknown", "The mail server did not accept this search.");
    const newest = [...found].sort((a, b) => b - a).slice(0, limit);
    if (newest.length === 0) return { folder, total: 0, messages: [] };
    const uidValidity = currentValidity(client);
    const fetched = await client.fetchAll(newest.join(","), SUMMARY_FIELDS, { uid: true });
    const messages = fetched.sort((a, b) => b.uid - a.uid).map((message) => toSummary(message, { accountId: request.accountId, folder, uidValidity }));
    return { folder, total: found.length, messages };
  } finally {
    lock.release();
  }
}

/** Replaces `cid:` references with the images they name, as long as the result stays small enough to hand over. */
function embedInlineImages(html: string, attachments: readonly Attachment[]): string {
  const images = new Map(attachments.flatMap((file) => (file.cid && /^image\/(?:png|jpe?g|gif|webp|bmp)$/iu.test(file.contentType) ? [[file.cid.toLowerCase(), file] as const] : [])));
  let budget = MAX_HTML_CHARS - html.length;
  return html.replace(/cid:([^"'\s)>]+)/giu, (reference, id: string) => {
    let name = id;
    try { name = decodeURIComponent(id); } catch { /* Not encoded after all. */ }
    const image = images.get(name.toLowerCase());
    if (!image) return reference;
    const data = `data:${image.contentType.toLowerCase()};base64,${image.content.toString("base64")}`;
    if (data.length > budget) return reference;
    budget -= data.length;
    return data;
  });
}

export function currentValidity(client: ImapFlow): string {
  return client.mailbox ? String(client.mailbox.uidValidity) : "";
}

export async function readMessage(client: ImapFlow, reference: MessageReference): Promise<MailMessage> {
  const lock = await client.getMailboxLock(reference.folder, { readOnly: true });
  try {
    if (currentValidity(client) !== reference.uidValidity) throw new MailServiceError("not_found", "This message id is out of date. Search again.");
    const message = await client.fetchOne(String(reference.uid), { ...SUMMARY_FIELDS, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true });
    if (!message || !message.source) throw new MailServiceError("not_found", "This message no longer exists in the folder.");
    const parsed = await simpleParser(message.source, { skipImageLinks: true, skipTextToHtml: true });
    const text = (parsed.text ?? "").replace(/\r\n/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
    const references = parsed.references ?? [];
    return {
      ...toSummary(message, reference),
      cc: addresses(message.envelope?.cc),
      replyTo: addresses(message.envelope?.replyTo),
      messageId: parsed.messageId ?? message.envelope?.messageId ?? null,
      references: Array.isArray(references) ? references : [references],
      text: text.slice(0, MAX_TEXT_CHARS),
      textTruncated: text.length > MAX_TEXT_CHARS || message.source.length >= MAX_SOURCE_BYTES,
      html: parsed.html && parsed.html.length <= MAX_HTML_CHARS ? embedInlineImages(parsed.html, parsed.attachments) : null,
      attachments: parsed.attachments
        .filter((attachment) => !attachment.related)
        .map((attachment) => ({ filename: attachment.filename || "attachment", contentType: attachment.contentType, size: attachment.size }))
    };
  } finally {
    lock.release();
  }
}

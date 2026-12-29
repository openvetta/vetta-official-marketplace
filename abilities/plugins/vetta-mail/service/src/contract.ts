/** Wire contract between the plugin and its local mail service. Types only, imported by both sides. */

export interface MailServer {
  host: string;
  port: number;
  /** true: TLS from the first byte. false: STARTTLS, which is then mandatory. */
  secure: boolean;
}

export interface MailAccountConfig {
  id: string;
  email: string;
  displayName?: string;
  username: string;
  password: string;
  imap: MailServer;
  smtp: MailServer;
  /** http://, socks4:// or socks5:// address. Without it the service connects directly, then tries the proxy in its environment. */
  proxy?: string;
}

export type MailErrorCode =
  | "auth_failed"
  | "unreachable"
  | "tls_failed"
  | "timeout"
  | "not_found"
  | "rejected"
  | "invalid_request"
  | "unknown";

export interface MailFailure {
  code: MailErrorCode;
  /** What the mail server or the network said. Never contains the password. */
  message: string;
}

export interface MailAccountStatus {
  accountId: string;
  state: "connecting" | "connected" | "error";
  error?: MailFailure;
}

export interface MailAddress {
  name?: string;
  address: string;
}

export interface MailSummary {
  /** Opaque reference to one message, valid until the server renumbers the folder. */
  id: string;
  accountId: string;
  folder: string;
  from: MailAddress[];
  to: MailAddress[];
  subject: string;
  date: string | null;
  unread: boolean;
  hasAttachments: boolean;
}

export interface MailAttachmentInfo {
  filename: string;
  contentType: string;
  size: number;
}

export interface MailMessage extends MailSummary {
  cc: MailAddress[];
  replyTo: MailAddress[];
  messageId: string | null;
  references: string[];
  text: string;
  textTruncated: boolean;
  /** The HTML body as the sender wrote it, inline images embedded. Untrusted: sanitize and isolate before showing. */
  html: string | null;
  attachments: MailAttachmentInfo[];
}

export interface MailFolder {
  path: string;
  name: string;
  role?: "inbox" | "sent" | "drafts" | "trash" | "junk" | "archive" | "all";
}

export interface MailSearchRequest {
  accountId: string;
  /** A folder path or a role such as "inbox", "sent" or "all". Defaults to the inbox. */
  folder?: string;
  query?: string;
  from?: string;
  to?: string;
  subject?: string;
  /** ISO dates. `since` is inclusive, `before` is exclusive. */
  since?: string;
  before?: string;
  unread?: boolean;
  limit?: number;
}

export interface MailSearchResult {
  folder: string;
  total: number;
  messages: MailSummary[];
}

export interface OutgoingMail {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
}

export interface MailSendResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
}

export interface MailConnectionTest {
  imap: { ok: true } | { ok: false; error: MailFailure };
  smtp: { ok: true } | { ok: false; error: MailFailure };
}

export interface NewMailEvent {
  seq: number;
  accountId: string;
  messages: MailSummary[];
}

export interface MailUpdates {
  /** Changes whenever the service process restarts; sequence numbers start over with it. */
  session: string;
  cursor: number;
  /** Goes up with every account status change. Send it back to be told about the next one. */
  revision: number;
  events: NewMailEvent[];
  accounts: MailAccountStatus[];
}

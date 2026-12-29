import { randomUUID } from "node:crypto";
import type { ImapFlow } from "imapflow";
import type { MailAccountConfig, MailConnectionTest, MailFolder, MailMessage, MailSearchRequest, MailSearchResult, MailSendResult, MailUpdates, NewMailEvent, OutgoingMail } from "./contract";
import { MailServiceError, toFailure } from "./failures";
import { listFolders, openImap, readMessage, searchMessages } from "./imap-session";
import { InboxWatcher } from "./inbox-watcher";
import { decodeReference } from "./message-reference";
import { sendMail, verifySmtp } from "./smtp-session";

const KEPT_EVENTS = 200;
const REQUEST_CONNECTION_IDLE_MS = 60_000;

interface AccountEntry {
  config: MailAccountConfig;
  fingerprint: string;
  watcher: InboxWatcher;
  /** Connection for searches and reads, separate from the one waiting for mail. Closed when unused. */
  requests?: { client: Promise<ImapFlow>; expires: NodeJS.Timeout };
}

/** All connected accounts. Passwords live here, in memory, for as long as the process runs. */
export class MailHub {
  private readonly session = randomUUID();
  private readonly entries = new Map<string, AccountEntry>();
  private readonly waiting = new Set<() => void>();
  private events: NewMailEvent[] = [];
  private cursor = 0;
  private statusRevision = 0;

  configure(accounts: MailAccountConfig[]): void {
    const wanted = new Map(accounts.map((account) => [account.id, account]));
    for (const id of [...this.entries.keys()]) if (!wanted.has(id)) this.remove(id);
    for (const [id, config] of wanted) {
      const fingerprint = JSON.stringify(config);
      const current = this.entries.get(id);
      if (current?.fingerprint === fingerprint) continue;
      this.remove(id);
      const watcher = new InboxWatcher(
        config,
        () => { this.statusRevision += 1; this.wakeReaders(); },
        (messages) => {
          this.cursor += 1;
          this.events = [...this.events, { seq: this.cursor, accountId: id, messages }].slice(-KEPT_EVENTS);
          this.wakeReaders();
        }
      );
      this.entries.set(id, { config, fingerprint, watcher });
      watcher.start();
    }
    this.statusRevision += 1;
    this.wakeReaders();
  }

  async updates(after: number | undefined, seenRevision: number | undefined, waitMs: number, signal: AbortSignal): Promise<MailUpdates> {
    const deadline = Date.now() + waitMs;
    while (after !== undefined && after >= this.cursor && seenRevision === this.statusRevision && !signal.aborted && Date.now() < deadline) {
      await this.nextChange(deadline - Date.now(), signal);
    }
    return {
      session: this.session,
      cursor: this.cursor,
      revision: this.statusRevision,
      events: after === undefined ? [] : this.events.filter((event) => event.seq > after),
      accounts: [...this.entries.values()].map((entry) => entry.watcher.status)
    };
  }

  folders(accountId: string): Promise<MailFolder[]> {
    return this.withConnection(accountId, listFolders);
  }

  search(request: MailSearchRequest): Promise<MailSearchResult> {
    return this.withConnection(request.accountId, (client) => searchMessages(client, request));
  }

  async read(id: string): Promise<MailMessage> {
    const reference = decodeReference(id);
    return this.withConnection(reference.accountId, (client) => readMessage(client, reference));
  }

  send(accountId: string, mail: OutgoingMail): Promise<MailSendResult> {
    return sendMail(this.entry(accountId).config, mail);
  }

  async test(account: MailAccountConfig): Promise<MailConnectionTest> {
    const attempt = async (task: () => Promise<void>) => {
      try {
        await task();
        return { ok: true } as const;
      } catch (error) {
        return { ok: false, error: toFailure(error) } as const;
      }
    };
    const [imap, smtp] = await Promise.all([
      attempt(async () => {
        const client = await openImap(account);
        try {
          // Some providers accept the login and only refuse once a mailbox is opened.
          await client.mailboxOpen("INBOX", { readOnly: true });
        } finally {
          client.close();
        }
      }),
      attempt(async () => { await verifySmtp(account); })
    ]);
    return { imap, smtp };
  }

  close(): void {
    for (const id of [...this.entries.keys()]) this.remove(id);
  }

  private entry(accountId: string): AccountEntry {
    const entry = this.entries.get(accountId);
    if (!entry) throw new MailServiceError("not_found", "This mail account is not connected.");
    return entry;
  }

  private remove(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    entry.watcher.stop();
    this.dropConnection(entry);
  }

  private dropConnection(entry: AccountEntry): void {
    const { requests } = entry;
    if (!requests) return;
    entry.requests = undefined;
    clearTimeout(requests.expires);
    requests.client.then((client) => client.close(), () => undefined);
  }

  private async withConnection<T>(accountId: string, task: (client: ImapFlow) => Promise<T>): Promise<T> {
    const entry = this.entry(accountId);
    for (let attempt = 0; ; attempt += 1) {
      const reused = entry.requests !== undefined;
      const client = await this.requestConnection(entry);
      try {
        return await task(client);
      } catch (error) {
        const lost = !client.usable;
        if (lost && entry.requests) this.dropConnection(entry);
        // A kept connection may have been closed by the server while idle. Everything here only reads, so once more is safe.
        if (!lost || !reused || attempt > 0) throw error;
      }
    }
  }

  private async requestConnection(entry: AccountEntry): Promise<ImapFlow> {
    if (entry.requests) {
      const client = await entry.requests.client;
      if (client.usable && entry.requests) {
        entry.requests.expires.refresh();
        return client;
      }
      this.dropConnection(entry);
    }
    const client = openImap(entry.config);
    const requests = { client, expires: setTimeout(() => this.dropConnection(entry), REQUEST_CONNECTION_IDLE_MS) };
    entry.requests = requests;
    try {
      return await client;
    } catch (error) {
      if (entry.requests === requests) this.dropConnection(entry);
      throw error;
    }
  }

  private wakeReaders(): void {
    for (const wake of [...this.waiting]) wake();
  }

  private nextChange(milliseconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        this.waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(done, milliseconds);
      signal.addEventListener("abort", done, { once: true });
      this.waiting.add(done);
    });
  }
}

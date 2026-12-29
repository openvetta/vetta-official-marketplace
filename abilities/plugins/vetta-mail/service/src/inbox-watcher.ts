import type { ImapFlow } from "imapflow";
import type { MailAccountConfig, MailAccountStatus, MailSummary } from "./contract";
import { toFailure } from "./failures";
import { currentValidity, openImap, SUMMARY_FIELDS, toSummary } from "./imap-session";

const FIRST_RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 5 * 60_000;
/** Some servers accept IDLE and then stay silent, so new mail is also looked for on a timer. */
const SAFETY_CHECK_MS = 2 * 60_000;
const MAX_ANNOUNCED = 20;

/** Keeps one connection on the inbox and reports mail that arrives after it was first opened. */
export class InboxWatcher {
  private stopped = false;
  private client: ImapFlow | undefined;
  private wake: (() => void) | undefined;
  private uidValidity = "";
  private nextUid = 0;
  private checking: Promise<void> | undefined;
  private checkAgain = false;
  status: MailAccountStatus;

  constructor(
    private readonly account: MailAccountConfig,
    private readonly onStatus: () => void,
    private readonly onMail: (messages: MailSummary[]) => void
  ) {
    this.status = { accountId: account.id, state: "connecting" };
  }

  start(): void {
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    this.client?.close();
    this.wake?.();
  }

  private setStatus(status: Omit<MailAccountStatus, "accountId">): void {
    if (this.stopped) return;
    this.status = { accountId: this.account.id, ...status };
    this.onStatus();
  }

  private async run(): Promise<void> {
    let retry = FIRST_RETRY_MS;
    while (!this.stopped) {
      try {
        await this.watchUntilClosed(() => { retry = FIRST_RETRY_MS; });
        if (!this.stopped) this.setStatus({ state: "connecting" });
      } catch (error) {
        const failure = toFailure(error);
        this.setStatus({ state: "error", error: failure });
        // Repeating a refused password can get the account locked. A new password restarts the watcher.
        if (failure.code === "auth_failed") return;
      }
      if (this.stopped) return;
      await this.sleep(retry);
      retry = Math.min(retry * 2, LONGEST_RETRY_MS);
    }
  }

  private async watchUntilClosed(onConnected: () => void): Promise<void> {
    const client = await openImap(this.account, { maxIdleTime: 4 * 60_000 });
    if (this.stopped) return client.close();
    this.client = client;
    const closed = new Promise<void>((resolve) => client.once("close", () => resolve()));
    const timer = setInterval(() => { void client.noop().then(() => this.check(client)).catch(() => client.close()); }, SAFETY_CHECK_MS);
    try {
      const mailbox = await client.mailboxOpen("INBOX", { readOnly: true });
      const validity = String(mailbox.uidValidity);
      if (validity !== this.uidValidity) {
        this.uidValidity = validity;
        this.nextUid = mailbox.uidNext;
      }
      client.on("exists", () => { void this.check(client).catch(() => client.close()); });
      onConnected();
      this.setStatus({ state: "connected" });
      // Mail that arrived while the connection was down.
      await this.check(client);
      await closed;
    } finally {
      clearInterval(timer);
      this.client = undefined;
      client.close();
    }
  }

  /** One check at a time; a request made meanwhile runs right after, so no arrival is missed or reported twice. */
  private check(client: ImapFlow): Promise<void> {
    if (this.checking) {
      this.checkAgain = true;
      return this.checking;
    }
    this.checking = (async () => {
      do {
        this.checkAgain = false;
        await this.collect(client);
      } while (this.checkAgain && !this.stopped);
      // On its own the client only starts waiting for mail after 15 quiet seconds.
      if (!this.stopped) void client.idle().catch(() => client.close());
    })().finally(() => { this.checking = undefined; });
    return this.checking;
  }

  private async collect(client: ImapFlow): Promise<void> {
    if (!client.mailbox || client.mailbox.exists === 0) return;
    // "n:*" always includes the last message, even when its uid is below n.
    const fetched = (await client.fetchAll(`${this.nextUid}:*`, SUMMARY_FIELDS, { uid: true })).filter((message) => message.uid >= this.nextUid);
    if (fetched.length === 0) return;
    this.nextUid = Math.max(...fetched.map((message) => message.uid)) + 1;
    const reference = { accountId: this.account.id, folder: "INBOX", uidValidity: currentValidity(client) };
    const unread = fetched.map((message) => toSummary(message, reference)).filter((message) => message.unread);
    if (unread.length > 0 && !this.stopped) this.onMail(unread.reverse().slice(0, MAX_ANNOUNCED));
  }

  private sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, milliseconds);
      function done() { clearTimeout(timer); resolve(); }
      this.wake = done;
    });
  }
}

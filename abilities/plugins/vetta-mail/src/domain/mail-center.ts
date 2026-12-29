import type { PluginContext, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import type { MailAccountConfig, MailAccountStatus, MailConnectionTest, MailFailure, MailSummary, MailUpdates } from "../../service/src/contract";
import { WORKSPACE_VIEW_ID } from "../constants";
import { AccountStore, type MailAccount } from "./account-store";
import { DraftStore, type MailDraft } from "./draft-store";
import { explainFailure } from "./failure-text";
import { MailRequestError, MailServiceClient } from "./mail-service-client";

const POLL_WAIT_MS = 50_000;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 60_000;

export interface MailCenterState {
  accounts: readonly MailAccount[] | undefined;
  drafts: readonly MailDraft[] | undefined;
  statuses: ReadonlyMap<string, MailAccountStatus>;
  /** The local service could not run. Account problems are in `statuses`. */
  serviceError: string | undefined;
  /** Goes up when mail arrives, so an open inbox knows to refresh. */
  arrivals: number;
}

export class ConnectionTestError extends Error {
  constructor(readonly test: MailConnectionTest) {
    super("The mail account could not be connected");
    this.name = "ConnectionTestError";
  }

  /** Receiving is reported first: when both fail they nearly always fail for the same reason. */
  get failure(): MailFailure {
    const { imap, smtp } = this.test;
    if (!imap.ok) return imap.error;
    if (!smtp.ok) return smtp.error;
    return { code: "unknown", message: this.message };
  }
}

/** Everything the plugin does with mail: accounts, drafts, the local service and new-mail notices. */
export class MailCenter {
  readonly accounts: AccountStore;
  readonly drafts: DraftStore;
  readonly client: MailServiceClient;
  private state: MailCenterState = { accounts: undefined, drafts: undefined, statuses: new Map(), serviceError: undefined, arrivals: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly releases: Array<() => void> = [];
  private disposed = false;
  private unseen = 0;
  private wake: (() => void) | undefined;

  constructor(private readonly ctx: PluginContext, loadedFrom: string) {
    this.accounts = new AccountStore(ctx.storage, ctx.secrets);
    this.drafts = new DraftStore(ctx.storage);
    this.client = new MailServiceClient(ctx.services, loadedFrom);
    this.releases.push(
      this.accounts.onChange((accounts) => { this.setState({ accounts }); this.wake?.(); }),
      this.drafts.onChange((drafts) => this.setState({ drafts }))
    );
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getState = (): MailCenterState => this.state;

  async start(): Promise<void> {
    if ((await this.drafts.list()).some((draft) => draft.status === "sending")) await this.drafts.recoverInterrupted(this.t("draft.interrupted"));
    this.setState({ accounts: await this.accounts.list(), drafts: await this.drafts.list() });
    void this.watch();
  }

  dispose(): void {
    // The service is left to the host: during a reload the next activation is already using it.
    this.disposed = true;
    for (const release of this.releases) release();
    this.wake?.();
  }

  readonly t = (key: string, values?: Record<string, string | number>): string => this.ctx.i18n.t(key, values);

  reportError(messageKey: string, error: unknown): void {
    this.ctx.ui.notify({ message: this.t(messageKey), error });
  }

  openExternal(url: string): void {
    void this.ctx.ui.openExternal(url);
  }

  openWorkspace(params: Record<string, string>): void {
    this.ctx.ui.openWorkspaceView(WORKSPACE_VIEW_ID, { params });
  }

  /** What the view puts into Vetta's own title bar; `null` gives the bar back. */
  setHeader(header: PluginWorkspaceViewHeader | null): void {
    this.ctx.ui.setWorkspaceViewHeader(WORKSPACE_VIEW_ID, header);
  }

  /** Signs in to both servers first; nothing is stored unless reading and sending both work. */
  async connect(account: Omit<MailAccount, "id">, password: string): Promise<MailAccount> {
    await this.client.ensureStarted();
    const { notify: _notify, ...config } = account;
    const test = await this.client.test({ ...config, id: "test", password });
    if (!test.imap.ok || !test.smtp.ok) throw new ConnectionTestError(test);
    const saved = await this.accounts.save(account, password);
    await this.pushAccounts();
    return saved;
  }

  async disconnect(accountId: string): Promise<void> {
    await this.accounts.remove(accountId);
    const { ready } = await this.accounts.credentials();
    if (ready.length === 0) await this.client.stop();
    else await this.pushAccounts();
  }

  /** Sends a draft the user confirmed. `revision` is the one they were looking at. */
  async sendDraft(draftId: string, revision: number): Promise<MailDraft> {
    const draft = await this.drafts.beginSending(draftId, revision);
    try {
      await this.ready();
      const { rejected } = await this.client.send(draft.accountId, {
        to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text, inReplyTo: draft.inReplyTo, references: draft.references
      });
      return await this.drafts.finishSending(draftId, { rejected });
    } catch (error) {
      await this.drafts.finishSending(draftId, { error: this.explain(error) });
      throw error;
    }
  }

  explain(error: unknown): string {
    if (error instanceof MailRequestError) return explainFailure(this.t, error.failure);
    return error instanceof Error ? error.message : String(error);
  }

  /**
   * Makes sure the service runs and knows the accounts, for callers that cannot wait for the background loop.
   * Accounts are handed over every time: right after launch the service can be up before it has them, and
   * repeating the same list changes nothing.
   */
  async ready(): Promise<void> {
    await this.client.ensureStarted();
    await this.pushAccounts();
  }

  clearUnseen(): void {
    this.unseen = 0;
    this.ctx.ui.setWorkspaceViewBadge(WORKSPACE_VIEW_ID, null);
  }

  private async pushAccounts(): Promise<void> {
    const { ready, missing } = await this.accounts.credentials();
    await this.client.configure(ready satisfies MailAccountConfig[]);
    const statuses = new Map([...this.state.statuses].filter(([id]) => ready.some((account) => account.id === id)));
    for (const accountId of missing) statuses.set(accountId, { accountId, state: "error", error: { code: "auth_failed", message: "" } });
    this.setState({ statuses });
  }

  /** Follows the service for as long as there are accounts: statuses, new mail, and restarts when it dies. */
  private async watch(): Promise<void> {
    let session: string | undefined;
    let cursor = 0;
    let revision = 0;
    let retry = FIRST_RETRY_MS;
    let attached = false;
    while (!this.disposed) {
      try {
        if ((await this.accounts.list()).length === 0) {
          attached = false;
          await this.pause();
          continue;
        }
        if (!attached) {
          await this.client.ensureStarted();
          const current = await this.client.updates();
          // The same process still has everything that arrived since; a new one starts counting again.
          if (current.session !== session) cursor = current.cursor;
          session = current.session;
          revision = current.revision;
          await this.pushAccounts();
          attached = true;
        }
        const updates = await this.client.updates({ cursor, revision }, POLL_WAIT_MS);
        if (this.disposed) return;
        cursor = updates.cursor;
        revision = updates.revision;
        retry = FIRST_RETRY_MS;
        this.apply(updates);
      } catch (error) {
        if (this.disposed) return;
        attached = false;
        if ((await this.accounts.list().catch(() => [])).length === 0) continue;
        if (retry > FIRST_RETRY_MS) this.setState({ serviceError: error instanceof Error ? error.message : String(error) });
        await this.pause(retry);
        retry = Math.min(retry * 2, LONGEST_RETRY_MS);
      }
    }
  }

  private apply(updates: MailUpdates): void {
    const statuses = new Map(this.state.statuses);
    for (const status of updates.accounts) statuses.set(status.accountId, status);
    const arrived = updates.events.flatMap((event) => event.messages);
    this.setState({ statuses, serviceError: undefined, arrivals: this.state.arrivals + arrived.length });
    if (arrived.length === 0) return;
    this.unseen += arrived.length;
    this.ctx.ui.setWorkspaceViewBadge(WORKSPACE_VIEW_ID, { kind: "count", count: this.unseen, tone: "accent" });
    const audible = new Set((this.state.accounts ?? []).filter((account) => account.notify).map((account) => account.id));
    this.announce(arrived.filter((message) => audible.has(message.accountId)));
  }

  private announce(messages: MailSummary[]): void {
    const newest = messages[0];
    if (!newest) return;
    const sender = newest.from[0]?.name || newest.from[0]?.address || this.t("mail.unknownSender");
    const subject = newest.subject || this.t("mail.noSubject");
    this.ctx.ui.notify({
      message: messages.length === 1 ? this.t("notice.one", { sender, subject }) : this.t("notice.many", { count: messages.length, sender, subject }),
      variant: "info",
      system: true,
      openView: { viewId: WORKSPACE_VIEW_ID, params: { tab: "inbox", message: newest.id } }
    });
  }

  private pause(milliseconds?: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = milliseconds === undefined ? undefined : setTimeout(done, milliseconds);
      function done() { clearTimeout(timer); resolve(); }
      this.wake = done;
      if (this.disposed) done();
    });
  }

  private setState(changes: Partial<MailCenterState>): void {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }
}

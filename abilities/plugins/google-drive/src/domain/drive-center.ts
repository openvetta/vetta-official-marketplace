import type { Disposable, PluginConnectionStatus, PluginContext, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { CREDENTIALS_URL, PROVIDER_ID, READ_SCOPE, WORKSPACE_VIEW_ID } from "../constants";
import { DriveClient } from "./drive-client";
import { DriveError } from "./drive-error";
import { CredentialsError, readCredentials } from "./google-credentials";

export interface DriveCenterState {
  status: PluginConnectionStatus | undefined;
  account: string | null;
  /** The browser is open and Vetta waits for the user to finish there. */
  connecting: boolean;
  problem: string | undefined;
  /** Goes up when the list of files may have changed. */
  revision: number;
}

/** The user's own Google credentials and the account signed in with them. */
export class DriveCenter {
  readonly client: DriveClient;
  private state: DriveCenterState = { status: undefined, account: null, connecting: false, problem: undefined, revision: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly connection: Disposable;
  private attempt = 0;

  constructor(private readonly ctx: PluginContext) {
    this.client = new DriveClient(ctx);
    this.connection = ctx.connections.onDidChange((status) => { if (status.providerId === PROVIDER_ID) this.setState({ status }); });
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getState = (): DriveCenterState => this.state;
  readonly t = (key: string, values?: Record<string, string | number>): string => this.ctx.i18n.t(key, values);

  /** Google lets the user untick single permissions, and then answers as if the missing files did not exist. */
  get limited(): boolean {
    const { status } = this.state;
    return status?.connected === true && !status.scopes.includes(READ_SCOPE);
  }

  async start(): Promise<void> {
    await this.refreshStatus();
    await this.loadAccount();
  }

  dispose(): void {
    this.connection.dispose();
    this.listeners.clear();
  }

  /** Keeps the client from the user's credentials file. Vetta stores it encrypted; the file is not needed afterwards. */
  async useCredentials(file: File): Promise<void> {
    this.cancelSignIn();
    this.setState({ problem: undefined });
    try {
      await this.ctx.connections.setClient(PROVIDER_ID, await readCredentials(file));
      await this.refreshStatus();
    } catch (error) {
      if (error instanceof CredentialsError) this.setState({ problem: this.t(`credentials.${error.reason}`) });
      else this.reportError("credentials.saveFailed", error);
    }
  }

  openCredentialsPage(): void {
    this.openExternal(CREDENTIALS_URL);
  }

  async signIn(): Promise<void> {
    const attempt = ++this.attempt;
    this.setState({ connecting: true, problem: undefined });
    try {
      const status = await this.ctx.connections.authorize(PROVIDER_ID);
      if (attempt !== this.attempt) return;
      this.setState({ status, revision: this.state.revision + 1 });
      await this.loadAccount();
    } catch (error) {
      // Pressing the button again replaces the page that was open; only the last one counts.
      if (attempt !== this.attempt) return;
      const message = error instanceof Error ? error.message : String(error);
      if (/access_denied/u.test(message)) this.setState({ problem: this.t("connect.declined") });
      else if (/timed out/iu.test(message)) this.setState({ problem: this.t("connect.timedOut") });
      else if (/invalid_client|unauthorized_client|deleted_client/u.test(message)) this.setState({ problem: this.t("credentials.refused") });
      else {
        this.setState({ problem: this.t("connect.failed") });
        this.ctx.ui.notify({ message: this.t("connect.failed"), error });
      }
    } finally {
      if (attempt === this.attempt) this.setState({ connecting: false });
    }
  }

  cancelSignIn(): void {
    this.attempt += 1;
    this.setState({ connecting: false });
  }

  filesChanged(): void {
    this.setState({ revision: this.state.revision + 1 });
  }

  async disconnect(): Promise<void> {
    await this.ctx.connections.disconnect(PROVIDER_ID);
    this.setState({ account: null, problem: undefined });
    await this.refreshStatus();
  }

  explain(error: unknown): string {
    if (error instanceof DriveError) return this.t(`failure.${error.code}`, { reason: error.message });
    return error instanceof Error ? error.message : String(error);
  }

  reportError(messageKey: string, error: unknown): void {
    this.ctx.ui.notify({ message: this.t(messageKey), error });
  }

  openExternal(link: string): void {
    void this.ctx.ui.openExternal(link);
  }

  setHeader(header: PluginWorkspaceViewHeader | null): void {
    this.ctx.ui.setWorkspaceViewHeader(WORKSPACE_VIEW_ID, header);
  }

  private async refreshStatus(): Promise<void> {
    this.setState({ status: await this.ctx.connections.getStatus(PROVIDER_ID) });
  }

  /** Only shown to the user, so failing to learn it is not a problem worth reporting. */
  private async loadAccount(): Promise<void> {
    if (!this.state.status?.connected) return;
    const account = await this.client.account().catch(() => null);
    if (account) this.setState({ account });
  }

  private setState(changes: Partial<DriveCenterState>): void {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }
}

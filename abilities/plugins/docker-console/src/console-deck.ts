import type { PluginContext, PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { WORKSPACE_VIEW_ID, type WorkspaceTab } from "./constants";
import { SettingsStore } from "./domain/console-settings";
import { DockerClient } from "./domain/docker-client";
import { DockerStore } from "./domain/docker-store";
import type { IncidentDesk } from "./domain/incident-types";
import { OperationGate } from "./domain/operation-gate";
import type { TextStorage } from "./domain/serial-file";
import { OncallWatch } from "./services/oncall/oncall-watch";
import { Observable } from "./shared/state/observable";

export interface WorkspaceParams {
  tab?: WorkspaceTab;
  /** Container name. */
  container?: string;
  /** Section inside a page, e.g. a detail tab. Each page defines its own values. */
  section?: string;
  incident?: string;
  operation?: string;
}

/**
 * Everything one activation of the plugin owns. Components receive it as a prop, so a reload never
 * leaves a page holding the previous activation's state.
 */
export class ConsoleDeck {
  readonly settings: SettingsStore;
  readonly client: DockerClient;
  readonly store: DockerStore;
  readonly gate: OperationGate;
  readonly oncall: OncallWatch;
  /** Folder of the conversation in front, or null. */
  readonly conversationCwd = new Observable<string | null>(null);
  private disposed = false;
  private loading: Promise<void> | null = null;

  constructor(readonly ctx: PluginContext) {
    const storage: TextStorage = ctx.storage;
    const onStorageError = (error: unknown): void => this.reportError("error.storage", error);
    this.settings = new SettingsStore(storage, onStorageError, (error) => this.reportUnreadableSettings(error));
    this.client = new DockerClient(ctx.command, () => this.settings.current().contextName);
    this.store = new DockerStore(this.client);
    this.gate = new OperationGate(this.client, this.store, this.settings, storage, onStorageError);
    this.oncall = new OncallWatch(this, storage, onStorageError);
  }

  get incidents(): IncidentDesk {
    return this.oncall;
  }

  /**
   * Resolves once the saved settings and the approval history have been read. Tools must wait for
   * it: until then the rules are only placeholders and the history is incomplete. Reading starts
   * on first use, which happens in `start()` and in every tool that waits for it.
   */
  get ready(): Promise<void> {
    this.loading ??= Promise.allSettled([this.settings.load(), this.gate.load()]).then((results) => {
      for (const result of results) if (result.status === "rejected") this.reportError("error.start", result.reason);
    });
    return this.loading;
  }

  async start(): Promise<void> {
    await this.ready;
    if (this.disposed) return;
    await this.oncall.start();
    // A deactivation in the middle of loading must not leave polling or the watch behind.
    if (this.disposed) return;
    this.store.start();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // Stop producing notifications first, then let waiting tool calls finish, then stop polling.
    this.oncall.dispose();
    this.gate.dispose();
    this.store.dispose();
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.i18n.t(key, params);
  }

  /** Go to a page. The address is the state, so back and forward work. */
  open(params: WorkspaceParams): void {
    const entries = Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "");
    this.ctx.ui.openWorkspaceView(WORKSPACE_VIEW_ID, { params: Object.fromEntries(entries) });
  }

  setHeader(header: PluginWorkspaceViewHeader | null): void {
    this.ctx.ui.setWorkspaceViewHeader(WORKSPACE_VIEW_ID, header);
  }

  reportError(key: string, error: unknown): void {
    this.ctx.ui.notify({ message: this.t(key), error });
  }

  openExternal(url: string): void {
    void this.ctx.ui.openExternal(url).catch((error: unknown) => this.reportError("error.openLink", error));
  }

  /**
   * Start a conversation in `cwd` with this request, so the user watches the agent work. Without a
   * folder to work in, the request goes to the input box for the user to send.
   */
  async handToAgent(prompt: string, cwd: string | null): Promise<void> {
    const folder = cwd ?? this.conversationCwd.get();
    try {
      if (!folder) {
        this.ctx.conversation.insertText(prompt);
        return;
      }
      await this.ctx.conversation.createSession(folder);
      const result = await this.ctx.conversation.sendPrompt(prompt);
      if (result.status === "failed") throw new Error(result.error?.message ?? "sendPrompt failed");
    } catch (error) {
      this.reportError("error.handoff", error);
    }
  }

  private reportUnreadableSettings(error: unknown): void {
    this.ctx.ui.notify({ message: this.t("settings.readFailed"), variant: "warning", error });
  }
}

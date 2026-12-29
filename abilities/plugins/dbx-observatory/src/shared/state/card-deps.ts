import type { ApprovalGate } from "../../domain/approval-gate";
import type { DbxApi } from "../../domain/dbx-client";
import type { ResultStore } from "../../domain/result-store";

/** What conversation cards need from the plugin and the host. */
export interface CardDeps {
  api: DbxApi;
  gate: ApprovalGate;
  results: ResultStore;
  /** Puts text into the input box for the user to finish; never sends it. */
  insertText(text: string): void;
  copy(text: string): Promise<void>;
}

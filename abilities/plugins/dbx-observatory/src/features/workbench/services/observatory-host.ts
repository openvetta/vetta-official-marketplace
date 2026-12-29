import type { PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import type { ObservatoryApi } from "../../../domain/observatory-client";

/** Narrow host adapter so the workspace component stays testable without a full PluginContext. */
export interface ObservatoryHost {
  setHeader(header: PluginWorkspaceViewHeader | null): void;
  notify?(message: string, error?: unknown): void;
}


import type { DriveCenter } from "../domain/drive-center";
import { DriveError } from "../domain/drive-error";

/** What the model should tell the user to do. Everything else keeps its own words. */
export function failForModel(center: DriveCenter, error: unknown): Error {
  if (!(error instanceof DriveError)) return error instanceof Error ? error : new Error(String(error));
  if (error.code === "not_connected") return new Error("Google Drive is not connected. Ask the user to open Google Drive in the Vetta sidebar and connect it.");
  if (error.code === "not_found") {
    return new Error(center.limited
      ? "Vetta may only see files it created, because the permission to view the user's files was not ticked. Ask the user to open Google Drive in the Vetta sidebar and sign in again."
      : "This file does not exist, or the connected Google account has no access to it.");
  }
  return new Error(center.explain(error));
}

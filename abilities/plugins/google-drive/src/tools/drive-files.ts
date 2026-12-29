import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { DriveCenter } from "../domain/drive-center";
import { toLocalIso } from "../shared/formatters/local-time";
import { failForModel } from "./model-error";

export function createDriveFilesTool(center: DriveCenter): PluginAgentToolRegistration<{ query?: string; limit?: number; pageToken?: string }> {
  return {
    id: "drive-files",
    name: "drive_files",
    label: "%tool.files.label%",
    description: "List or search the user's Google Drive, including files shared with them. Searches names and full text; without a query it lists the most recently changed files. Returns ids for drive_read and drive_download, not content.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words in the file name or text." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 30." },
        pageToken: { type: "string", description: "nextPageToken of the previous call, for more results of the same query." }
      },
      additionalProperties: false
    },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 100_000,
    handler: async ({ trigger: { input } }) => {
      try {
        const { files, nextPageToken } = await center.client.list({ query: input.query, pageSize: input.limit ?? 30, pageToken: input.pageToken });
        return {
          files: files.map((file) => ({
            id: file.id, name: file.name, mimeType: file.mimeType, modified: toLocalIso(file.modifiedTime), link: file.webViewLink,
            ...(file.size ? { bytes: Number(file.size) } : {}), ...(file.owners?.[0]?.emailAddress ? { owner: file.owners[0].emailAddress } : {})
          })),
          ...(nextPageToken ? { nextPageToken } : {}),
          ...(center.limited ? { note: "Incomplete: the permission to view the user's files was not ticked, so only files Vetta created are listed. The user can sign in again on the Google Drive page in the Vetta sidebar." } : {})
        };
      } catch (error) {
        throw failForModel(center, error);
      }
    }
  };
}

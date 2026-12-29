import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { DriveCenter } from "../domain/drive-center";
import type { NewDriveFile } from "../domain/drive-client";
import { GOOGLE_DOCUMENT, GOOGLE_SPREADSHEET } from "../domain/file-kinds";
import { failForModel } from "./model-error";

interface CreateInput {
  kind: "document" | "spreadsheet" | "text";
  name: string;
  content: string;
}

const TARGETS: Record<CreateInput["kind"], Pick<NewDriveFile, "mimeType" | "contentType">> = {
  document: { mimeType: GOOGLE_DOCUMENT, contentType: "text/markdown" },
  spreadsheet: { mimeType: GOOGLE_SPREADSHEET, contentType: "text/csv" },
  text: { mimeType: "text/plain", contentType: "text/plain" }
};

export function createDriveCreateTool(center: DriveCenter): PluginAgentToolRegistration<CreateInput> {
  return {
    id: "drive-create",
    name: "drive_create",
    label: "%tool.create.label%",
    description: "Create a new file in the user's Google Drive and return its link: a Google Doc from Markdown, a Google Sheet from CSV, or a plain text file. Use it only when the user asks to put something in Google Drive. The file is private to the user. It always makes a new file; it cannot change, share or delete existing ones.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["document", "spreadsheet", "text"] },
        name: { type: "string", description: "File name shown in Drive. Give text files an extension, such as notes.txt." },
        content: { type: "string", description: "The complete content: Markdown for a document, CSV with a header row for a spreadsheet." }
      },
      required: ["kind", "name", "content"],
      additionalProperties: false
    },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 100_000,
    handler: async ({ trigger: { input } }) => {
      const name = input.name.trim();
      if (!name || !input.content.trim()) throw new Error("name and content are required");
      try {
        const file = await center.client.create({ name, content: input.content, ...TARGETS[input.kind] });
        center.filesChanged();
        return { id: file.id, name: file.name, link: file.webViewLink };
      } catch (error) {
        throw failForModel(center, error);
      }
    }
  };
}

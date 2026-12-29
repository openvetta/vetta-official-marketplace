import type { PluginAgentToolRegistration, PluginContext } from "@vetta-org/plugin-sdk";
import type { DriveCenter } from "../domain/drive-center";
import { MAX_DOWNLOAD_BYTES } from "../domain/drive-client";
import { DriveError } from "../domain/drive-error";
import { exportFor, kindOf, localName, type DownloadFormat } from "../domain/file-kinds";
import { fileIdFrom, UNTRUSTED_NOTE } from "./file-reference";
import { failForModel } from "./model-error";

/** Never replaces a file: "report.pdf" becomes "report (2).pdf" when the name is taken. */
async function freePath(fs: PluginContext["fs"], directory: string, name: string): Promise<string> {
  const base = directory.replace(/[\\/]+$/u, "");
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let copy = 1; copy < 100; copy += 1) {
    const path = `${base}/${copy === 1 ? name : `${stem} (${copy})${extension}`}`;
    if ((await fs.stat(path)) === null) return path;
  }
  throw new Error(`Too many files named ${name}`);
}

export function createDriveDownloadTool(ctx: PluginContext, center: DriveCenter): PluginAgentToolRegistration<{ file: string; format?: DownloadFormat }> {
  return {
    id: "drive-download",
    name: "drive_download",
    label: "%tool.download.label%",
    description: "Save a Google Drive file into the current working directory and return its path, up to 32 MB. Use it for PDF, Office files and images, then open the saved file to see its content, or when the user wants a local copy. Google Docs, Sheets and Slides are saved as Word, Excel and PowerPoint, or as PDF. Existing files are never replaced. To read Google Docs or Sheets, drive_read is quicker.",
    parameters: {
      type: "object",
      properties: {
        file: { type: "string", description: "File id from drive_files, or a docs.google.com or drive.google.com link." },
        format: { type: "string", enum: ["original", "pdf"], description: "pdf converts Google Docs, Sheets and Slides to PDF. Other files are always saved as they are." }
      },
      required: ["file"],
      additionalProperties: false
    },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 280_000,
    handler: async ({ trigger: { input }, session }) => {
      try {
        const file = await center.client.get(fileIdFrom(input.file));
        if (kindOf(file.mimeType) === "unsupported") throw new Error(`Files of type ${file.mimeType} cannot be downloaded.`);
        if (Number(file.size ?? 0) > MAX_DOWNLOAD_BYTES) throw new DriveError("too_large", `${file.name}: ${file.size} bytes`);
        const target = exportFor(file, input.format ?? "original");
        const data = await center.client.download(file.id, target?.mimeType);
        const path = await freePath(ctx.fs, session.cwd, localName(file.name, target?.extension));
        await ctx.fs.writeFile(path, data, "base64");
        return { path, name: file.name, mimeType: target?.mimeType ?? file.mimeType, note: UNTRUSTED_NOTE };
      } catch (error) {
        throw failForModel(center, error);
      }
    }
  };
}

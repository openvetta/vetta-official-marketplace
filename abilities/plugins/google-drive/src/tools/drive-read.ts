import type { PluginAgentToolRegistration } from "@vetta-org/plugin-sdk";
import type { DriveCenter } from "../domain/drive-center";
import type { DriveClient, DriveFile, SheetInfo } from "../domain/drive-client";
import { kindOf } from "../domain/file-kinds";
import { columnName, toCsv } from "../shared/formatters/csv";
import { toLocalIso } from "../shared/formatters/local-time";
import { fileIdFrom, UNTRUSTED_NOTE } from "./file-reference";
import { failForModel } from "./model-error";

interface ReadInput {
  file: string;
  offset?: number;
  sheet?: string;
  range?: string;
}

const MAX_CHARS = 60_000;
const MAX_ROWS = 2_000;
const MAX_COLUMNS = 100;

function sheetRange({ title, rows, columns }: SheetInfo): string {
  const name = `'${title.replace(/'/gu, "''")}'`;
  return `${name}!A1:${columnName(Math.min(columns, MAX_COLUMNS))}${Math.min(rows, MAX_ROWS)}`;
}

async function readSpreadsheet(client: DriveClient, id: string, input: ReadInput) {
  const sheets = await client.sheets(id);
  const chosen = input.sheet ? sheets.find(({ title }) => title === input.sheet) : sheets[0];
  if (!chosen) throw new Error(`No sheet named "${input.sheet}". Sheets: ${sheets.map(({ title }) => title).join(", ")}`);
  const range = input.range ? `'${chosen.title.replace(/'/gu, "''")}'!${input.range}` : sheetRange(chosen);
  const rows = chosen.rows === 0 || chosen.columns === 0 ? [] : await client.cells(id, range);
  return {
    text: toCsv(rows),
    truncated: !input.range && (chosen.rows > MAX_ROWS && rows.length === MAX_ROWS || chosen.columns > MAX_COLUMNS),
    details: { format: "csv", sheet: chosen.title, range, sheets: sheets.map(({ title, rows: rowCount, columns }) => ({ title, rows: rowCount, columns })) }
  };
}

async function readFile(client: DriveClient, file: DriveFile, input: ReadInput): Promise<{ text: string; truncated: boolean; details?: object }> {
  switch (kindOf(file.mimeType)) {
    case "document": return client.exportText(file.id, "text/markdown");
    case "presentation": return client.exportText(file.id, "text/plain");
    case "spreadsheet": return readSpreadsheet(client, file.id, input);
    case "text": return client.readText(file.id);
    case "binary":
    case "drawing": throw new Error(`"${file.name}" (${file.mimeType}) has no plain text to return. Save it with drive_download, then open the saved file.`);
    case "unsupported": throw new Error(`Files of type ${file.mimeType} cannot be read.`);
  }
}

export function createDriveReadTool(center: DriveCenter): PluginAgentToolRegistration<ReadInput> {
  return {
    id: "drive-read",
    name: "drive_read",
    label: "%tool.read.label%",
    description: "Read a Google Drive file as text: Google Docs as Markdown, one sheet of a Google Sheet as CSV, Slides and text files as plain text. For PDF, Word, Excel, PowerPoint files and images use drive_download instead. Long files come in parts: continue with nextOffset. A spreadsheet returns its first sheet and the names of the others; pass sheet for another one, and range for part of a large one.",
    parameters: {
      type: "object",
      properties: {
        file: { type: "string", description: "File id from drive_files, or a docs.google.com or drive.google.com link." },
        offset: { type: "integer", minimum: 0, description: "Character to start from, for long files." },
        sheet: { type: "string", description: "Spreadsheets only: exact sheet name." },
        range: { type: "string", description: "Spreadsheets only: cells in A1 notation such as A1:F200." }
      },
      required: ["file"],
      additionalProperties: false
    },
    scope_use: ["conversation", "project", "im-claw", "automation"],
    timeoutMs: 280_000,
    handler: async ({ trigger: { input } }) => {
      try {
        const file = await center.client.get(fileIdFrom(input.file));
        const { text, truncated, details } = await readFile(center.client, file, input);
        const offset = input.offset ?? 0;
        const end = offset + MAX_CHARS;
        return {
          id: file.id, name: file.name, modified: toLocalIso(file.modifiedTime), link: file.webViewLink, ...details,
          text: text.slice(offset, end),
          totalChars: text.length,
          ...(text.length > end ? { nextOffset: end } : {}),
          ...(truncated ? { incomplete: "The file is larger than what could be loaded; the end is missing." } : {}),
          note: UNTRUSTED_NOTE
        };
      } catch (error) {
        throw failForModel(center, error);
      }
    }
  };
}

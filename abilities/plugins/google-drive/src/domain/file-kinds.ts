import type { DriveFile } from "./drive-client";

export const GOOGLE_DOCUMENT = "application/vnd.google-apps.document";
export const GOOGLE_SPREADSHEET = "application/vnd.google-apps.spreadsheet";
export const GOOGLE_PRESENTATION = "application/vnd.google-apps.presentation";
export const GOOGLE_FOLDER = "application/vnd.google-apps.folder";
const GOOGLE_DRAWING = "application/vnd.google-apps.drawing";

export type FileKind = "document" | "spreadsheet" | "presentation" | "drawing" | "text" | "binary" | "unsupported";

const GOOGLE_KINDS: Record<string, FileKind> = {
  [GOOGLE_DOCUMENT]: "document", [GOOGLE_SPREADSHEET]: "spreadsheet", [GOOGLE_PRESENTATION]: "presentation", [GOOGLE_DRAWING]: "drawing"
};
const TEXT_TYPES = /^(?:text\/|application\/(?:json|xml|yaml|x-yaml|javascript|typescript|x-sh|sql|x-ndjson|toml)\b)|\+(?:json|xml)$/u;

export function kindOf(mimeType: string): FileKind {
  if (mimeType.startsWith("application/vnd.google-apps.")) return GOOGLE_KINDS[mimeType] ?? "unsupported";
  return TEXT_TYPES.test(mimeType) && mimeType !== "text/rtf" ? "text" : "binary";
}

export type DownloadFormat = "original" | "pdf";
const OFFICE = "application/vnd.openxmlformats-officedocument.";
const EXPORTS: Partial<Record<FileKind, { mimeType: string; extension: string }>> = {
  document: { mimeType: `${OFFICE}wordprocessingml.document`, extension: "docx" },
  spreadsheet: { mimeType: `${OFFICE}spreadsheetml.sheet`, extension: "xlsx" },
  presentation: { mimeType: `${OFFICE}presentationml.presentation`, extension: "pptx" },
  drawing: { mimeType: "image/png", extension: "png" }
};

/** How a Google file becomes a file on disk; undefined for files that already are one. */
export function exportFor(file: Pick<DriveFile, "mimeType">, format: DownloadFormat): { mimeType: string; extension: string } | undefined {
  const native = EXPORTS[kindOf(file.mimeType)];
  return native && format === "pdf" ? { mimeType: "application/pdf", extension: "pdf" } : native;
}

/** A name whose extension tells the file icon what a Google file is. */
export function iconName(file: Pick<DriveFile, "name" | "mimeType">): string {
  const native = EXPORTS[kindOf(file.mimeType)];
  return native ? `file.${native.extension}` : file.name;
}

/** Safe as a file name on every system Vetta runs on. */
export function localName(name: string, extension: string | undefined): string {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]+/gu, "_").replace(/^\.+|[. ]+$/gu, "").slice(0, 120) || "file";
  return extension && !clean.toLowerCase().endsWith(`.${extension}`) ? `${clean}.${extension}` : clean;
}

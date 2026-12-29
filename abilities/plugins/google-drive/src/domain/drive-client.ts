import type { PluginContext, PluginNetworkBody, PluginNetworkRequest, PluginNetworkResponse } from "@vetta-org/plugin-sdk";
import { PROVIDER_ID } from "../constants";
import { DriveError, toDriveError } from "./drive-error";
import { GOOGLE_FOLDER } from "./file-kinds";

const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const SHEETS_URL = "https://sheets.googleapis.com/v4/spreadsheets";
const FILE_FIELDS = "id,name,mimeType,size,modifiedTime,webViewLink,owners(displayName,emailAddress)";
export const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const MAX_TEXT_BYTES = 8 * 1024 * 1024;

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  /** Bytes, as text. Missing for Google's own formats. */
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

export interface DriveFilePage {
  files: DriveFile[];
  nextPageToken?: string;
}

export interface SheetInfo {
  title: string;
  rows: number;
  columns: number;
}

export interface NewDriveFile {
  name: string;
  /** What it becomes in Drive. The same as `contentType` for a plain upload. */
  mimeType: string;
  contentType: string;
  content: string;
}

type Request = Omit<PluginNetworkRequest, "url" | "headers">;

function url(base: string, params: Record<string, string | string[] | undefined>): string {
  const result = new URL(base);
  for (const [name, value] of Object.entries(params)) for (const item of [value ?? []].flat()) result.searchParams.append(name, item);
  return result.toString();
}

function utf8ToBase64(text: string): string {
  let binary = "";
  const bytes = new TextEncoder().encode(text);
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

/** Search terms go inside single quotes in Drive's query language. */
export function quote(term: string): string {
  return `'${term.replace(/\\/gu, "\\\\").replace(/'/gu, "\\'")}'`;
}

/** Drive and Sheets: reads everything the account can see, writes only new files. */
export class DriveClient {
  constructor(private readonly ctx: Pick<PluginContext, "connections" | "network">) {}

  async account(): Promise<string | null> {
    const { user } = await this.json<{ user?: { emailAddress?: string } }>(url("https://www.googleapis.com/drive/v3/about", { fields: "user(emailAddress)" }));
    return user?.emailAddress ?? null;
  }

  list(options: { query?: string; pageToken?: string; pageSize?: number } = {}): Promise<DriveFilePage> {
    const term = options.query?.trim();
    const conditions = ["trashed = false", `mimeType != '${GOOGLE_FOLDER}'`, ...(term ? [`(name contains ${quote(term)} or fullText contains ${quote(term)})`] : [])];
    return this.json(url(FILES_URL, {
      q: conditions.join(" and "),
      // Drive refuses an order together with a full-text search, and ranks by relevance instead.
      orderBy: term ? undefined : "modifiedTime desc",
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      pageSize: String(options.pageSize ?? 50),
      pageToken: options.pageToken,
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true"
    }));
  }

  get(id: string): Promise<DriveFile> {
    return this.json(url(`${FILES_URL}/${encodeURIComponent(id)}`, { fields: FILE_FIELDS, supportsAllDrives: "true" }));
  }

  async exportText(id: string, mimeType: string): Promise<{ text: string; truncated: boolean }> {
    return this.text(url(`${FILES_URL}/${encodeURIComponent(id)}/export`, { mimeType }), "utf-8");
  }

  async readText(id: string): Promise<{ text: string; truncated: boolean }> {
    return this.text(this.mediaUrl(id), "auto");
  }

  /** The file's bytes as base64, converted to `exportAs` when it is one of Google's own formats. */
  async download(id: string, exportAs?: string): Promise<string> {
    const source = exportAs ? url(`${FILES_URL}/${encodeURIComponent(id)}/export`, { mimeType: exportAs }) : this.mediaUrl(id);
    return (await this.send<string>(source, { responseType: "base64", maxBytes: MAX_DOWNLOAD_BYTES })).body;
  }

  async sheets(id: string): Promise<SheetInfo[]> {
    const body = await this.json<{ sheets?: Array<{ properties: { title: string; sheetType?: string; gridProperties?: { rowCount?: number; columnCount?: number } } }> }>(
      url(`${SHEETS_URL}/${encodeURIComponent(id)}`, { fields: "sheets.properties(title,sheetType,gridProperties(rowCount,columnCount))" })
    );
    return (body.sheets ?? []).flatMap(({ properties: { title, sheetType, gridProperties } }) =>
      (sheetType && sheetType !== "GRID" ? [] : [{ title, rows: gridProperties?.rowCount ?? 0, columns: gridProperties?.columnCount ?? 0 }]));
  }

  async cells(id: string, range: string): Promise<string[][]> {
    return (await this.json<{ values?: string[][] }>(url(`${SHEETS_URL}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`, { valueRenderOption: "FORMATTED_VALUE" }))).values ?? [];
  }

  create(file: NewDriveFile): Promise<DriveFile> {
    const body: PluginNetworkBody = {
      type: "multipart",
      // Drive reads the parts in order: what the file is, then what is in it.
      files: [
        { fieldName: "metadata", fileName: "metadata.json", mimeType: "application/json", data: utf8ToBase64(JSON.stringify({ name: file.name, mimeType: file.mimeType })) },
        { fieldName: "file", fileName: "content", mimeType: file.contentType, data: utf8ToBase64(file.content) }
      ]
    };
    return this.json(url(UPLOAD_URL, { uploadType: "multipart", fields: FILE_FIELDS }), { method: "POST", body });
  }

  private mediaUrl(id: string): string {
    return url(`${FILES_URL}/${encodeURIComponent(id)}`, { alt: "media", supportsAllDrives: "true" });
  }

  private async json<T>(target: string, request: Request = {}): Promise<T> {
    return (await this.send<T>(target, { ...request, responseType: "json" })).body;
  }

  private async text(target: string, encoding: string): Promise<{ text: string; truncated: boolean }> {
    const response = await this.send<string>(target, { responseType: "text", encoding, maxBytes: MAX_TEXT_BYTES, overflow: "truncate" });
    return { text: response.body.replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n"), truncated: response.truncated === true };
  }

  private async send<T>(target: string, request: Request): Promise<PluginNetworkResponse<T>> {
    let response = await this.attempt<T>(target, request, false);
    if (response.status === 401) response = await this.attempt<T>(target, request, true);
    if (!response.ok) throw toDriveError(response.status, request.responseType === "base64" ? decodeBase64(response.body) : response.body);
    return response;
  }

  private async attempt<T>(target: string, request: Request, forceRefresh: boolean): Promise<PluginNetworkResponse<T>> {
    try {
      const token = await this.ctx.connections.getAccessToken(PROVIDER_ID, forceRefresh ? { forceRefresh } : undefined);
      if (!token) throw new DriveError("not_connected", "Google Drive is not connected.");
      return await this.ctx.network.request<T>({ timeoutMs: 90_000, ...request, url: target, headers: { Authorization: `Bearer ${token}` } });
    } catch (error) {
      if (error instanceof DriveError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new DriveError(/exceeds \d+ bytes/u.test(message) ? "too_large" : "unreachable", message);
    }
  }
}

function decodeBase64(body: unknown): string {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(String(body)), (character) => character.charCodeAt(0)));
  } catch {
    return "";
  }
}

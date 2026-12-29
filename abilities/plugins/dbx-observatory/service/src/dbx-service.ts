import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  PLUGIN_ID,
  SERVICE_VERSION,
  type ConnectionsResponse,
  type DbxConnection,
  type DbxSettings,
  type ExecuteRequest,
  type ExecuteResponse,
  type ExplainRequest,
  type ExplainResponse,
  type HealthResponse,
  type QueryRequest,
  type SchemaRequest,
  type SchemaResponse,
  type StatementResult,
} from "./contract";
import type { DbxMcpClient } from "./dbx-mcp-client";
import { DbxError } from "./service-error";
import { SettingsStore, validateSettingsUpdate } from "./settings-store";

export type DbxClient = Pick<
  DbxMcpClient,
  | "getStatus"
  | "listConnections"
  | "query"
  | "execute"
  | "explain"
  | "listDatabases"
  | "listTables"
  | "describeTables"
  | "searchSchema"
  | "close"
>;

export interface DbxServiceOptions {
  dataDir: string;
  createClient: (customPath: string | null) => DbxClient;
}

/** Files version 0.1 collected in the background; nothing reads them any more. */
const RETIRED_FILES = ["history", "latest", "connections.json"];

/** Talks to DBX on demand. Results and SQL are never written to disk. */
export class DbxService {
  private readonly settingsStore: SettingsStore;
  private readonly createClient: DbxServiceOptions["createClient"];
  private client: DbxClient;
  private connectionCache: DbxConnection[] | null = null;

  constructor({ dataDir, createClient }: DbxServiceOptions) {
    for (const name of RETIRED_FILES) {
      try {
        rmSync(join(dataDir, name), { recursive: true, force: true });
      } catch {
        // Leftovers are harmless; the service must still start.
      }
    }
    this.settingsStore = new SettingsStore(dataDir);
    this.createClient = createClient;
    this.client = createClient(this.settingsStore.get().dbxMcpPath);
  }

  health(): HealthResponse {
    return { ok: true, service: PLUGIN_ID, version: SERVICE_VERSION };
  }

  /** Cached in memory so resolving a name does not add a DBX call to every query. */
  async connections(refresh: boolean): Promise<ConnectionsResponse> {
    if (refresh || !this.connectionCache) this.connectionCache = await this.client.listConnections();
    return { connections: this.connectionCache, dbxMcp: this.client.getStatus() };
  }

  query(request: QueryRequest): Promise<StatementResult> {
    return this.client.query(request);
  }

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    return { statements: await this.client.execute(request) };
  }

  explain(request: ExplainRequest): Promise<ExplainResponse> {
    return this.client.explain(request);
  }

  async schema(request: SchemaRequest): Promise<SchemaResponse> {
    const { connectionId, tables, keyword } = request;
    const scope = {
      ...(request.database === undefined ? {} : { database: request.database }),
      ...(request.schema === undefined ? {} : { schema: request.schema }),
    };
    if (tables?.length) {
      return { kind: "details", tables: await this.client.describeTables(connectionId, scope, tables) };
    }
    if (keyword) return { kind: "matches", matches: await this.client.searchSchema(connectionId, scope, keyword) };
    if (request.database === undefined) {
      const { connections } = await this.connections(false);
      const connection = connections.find((item) => item.id === connectionId);
      if (!connection) throw new DbxError("not_found", "Unknown connection.");
      // Without a default database (common on MySQL) the next useful step is choosing one.
      if (!connection.database) {
        const databases = await this.client.listDatabases(connectionId);
        if (databases.length > 1) return { kind: "databases", databases };
      }
    }
    return { kind: "tables", tables: await this.client.listTables(connectionId, scope) };
  }

  settings(): DbxSettings {
    return this.settingsStore.get();
  }

  async updateSettings(raw: unknown): Promise<DbxSettings> {
    const before = this.settingsStore.get();
    const next = this.settingsStore.update(validateSettingsUpdate(raw));
    if (before.dbxMcpPath !== next.dbxMcpPath) {
      const previous = this.client;
      this.client = this.createClient(next.dbxMcpPath);
      this.connectionCache = null;
      await previous.close();
    }
    return next;
  }

  close(): Promise<void> {
    return this.client.close();
  }
}

import type { ConnectionSummary, ServiceFailure } from "../../service/src/contract";

/** Connection fields that are safe to show the model. `note` is never included. */
export interface PublicConnection {
  id: string;
  name: string;
  engine: string | null;
  dbType: string;
  host: string | null;
  port: number | null;
  database: string | null;
  groupPath: string[];
  supported: boolean;
  enabled: boolean;
  environment: string;
  status: string;
  serverVersion: string | null;
  lastSampleAt: number | null;
  lastError: ServiceFailure | null;
}

export interface ConnectionCandidate {
  id: string;
  name: string;
  engine: string | null;
  dbType: string;
  host: string | null;
  port: number | null;
  database: string | null;
  environment: string;
  enabled: boolean;
  status: string;
}

export type ConnectionResolution =
  | { kind: "found"; connection: ConnectionSummary }
  | { kind: "ambiguous"; candidates: ConnectionCandidate[] }
  | { kind: "not_found"; availableConnections: ConnectionCandidate[] };

const MAX_CANDIDATES = 50;

export function toPublicConnection(connection: ConnectionSummary): PublicConnection {
  return {
    id: connection.id,
    name: connection.name,
    engine: connection.engine,
    dbType: connection.dbType,
    host: connection.host,
    port: connection.port,
    database: connection.database,
    groupPath: connection.groupPath,
    supported: connection.supported,
    enabled: connection.enabled,
    environment: connection.environment,
    status: connection.status,
    serverVersion: connection.serverVersion,
    lastSampleAt: connection.lastSampleAt,
    lastError: connection.lastError,
  };
}

export function toConnectionCandidate(connection: ConnectionSummary): ConnectionCandidate {
  return {
    id: connection.id,
    name: connection.name,
    engine: connection.engine,
    dbType: connection.dbType,
    host: connection.host,
    port: connection.port,
    database: connection.database,
    environment: connection.environment,
    enabled: connection.enabled,
    status: connection.status,
  };
}

/**
 * Resolves a connection by exact id, then by case-insensitive name.
 * Duplicate names (common in DBX) always return every match; the first match is never picked.
 */
export function resolveConnection(
  connections: readonly ConnectionSummary[],
  reference: string,
): ConnectionResolution {
  const wanted = reference.trim();
  const byId = connections.find((connection) => connection.id === wanted);
  if (byId) return { kind: "found", connection: byId };

  const lowered = wanted.toLowerCase();
  const byName = connections.filter((connection) => connection.name.trim().toLowerCase() === lowered);
  if (byName.length === 1) return { kind: "found", connection: byName[0]! };
  if (byName.length > 1) {
    return { kind: "ambiguous", candidates: byName.slice(0, MAX_CANDIDATES).map(toConnectionCandidate) };
  }
  return {
    kind: "not_found",
    availableConnections: connections.slice(0, MAX_CANDIDATES).map(toConnectionCandidate),
  };
}

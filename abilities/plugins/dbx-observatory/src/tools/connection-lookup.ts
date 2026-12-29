import type { DbxConnection } from "../../service/src/contract";
import type { DbxApi } from "../domain/dbx-client";
import type { ConnectionLabel, ToolFailure } from "../domain/tool-payload";
import { failure } from "./tool-failure";

export function connectionLabel(connection: DbxConnection): ConnectionLabel {
  return { id: connection.id, name: connection.name, type: connection.dbType };
}

export function describeConnection({ groupPath, ...connection }: DbxConnection): Record<string, unknown> {
  return { ...connection, ...(groupPath.length > 0 ? { group: groupPath.join(" / ") } : {}) };
}

function find(connections: readonly DbxConnection[], reference: string): DbxConnection[] {
  const byId = connections.filter((connection) => connection.id === reference);
  if (byId.length > 0) return byId;
  const name = reference.toLowerCase();
  return connections.filter((connection) => connection.name.trim().toLowerCase() === name);
}

/** Resolves an id or a name. Duplicate names are returned as candidates, never guessed. */
export async function lookupConnection(
  api: DbxApi,
  reference: string,
): Promise<{ ok: true; connection: DbxConnection } | ToolFailure> {
  const wanted = String(reference ?? "").trim();
  let { connections } = await api.connections();
  let found = find(connections, wanted);
  if (found.length === 0) {
    // It may have been added in DBX since the list was read.
    ({ connections } = await api.connections(true));
    found = find(connections, wanted);
  }
  if (found.length === 1) return { ok: true, connection: found[0]! };
  if (found.length > 1) {
    return failure(
      "connection_ambiguous",
      `${found.length} DBX connections are named "${wanted}".`,
      "Ask the user which one they mean, then pass its id.",
      found.map(describeConnection),
    );
  }
  return failure(
    "connection_not_found",
    `DBX has no connection named "${wanted}".`,
    "Pick one of the candidates, or ask the user to add the connection in DBX.",
    connections.slice(0, 50).map(describeConnection),
  );
}

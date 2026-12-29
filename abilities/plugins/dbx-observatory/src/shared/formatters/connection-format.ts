import type { ConnectionSummary } from "../../../service/src/contract";
import { EMPTY_VALUE } from "./metric-formatters";

const ENGINE_LABELS = {
  postgres: "PostgreSQL",
  mysql: "MySQL",
  mariadb: "MariaDB",
} as const;

export function connectionTypeLabel(
  connection: Pick<ConnectionSummary, "engine" | "dbType">,
): string {
  if (connection.engine) return ENGINE_LABELS[connection.engine];
  const raw = connection.dbType.trim();
  return raw || EMPTY_VALUE;
}

/** Host, port and database in one compact line; never an empty string. */
export function connectionAddress(
  connection: Pick<ConnectionSummary, "host" | "port" | "database">,
): string {
  const host = connection.host?.trim() ?? "";
  const database = connection.database?.trim() ?? "";
  const hostPart = host ? (connection.port ? `${host}:${connection.port}` : host) : "";
  if (hostPart && database) return `${hostPart} / ${database}`;
  if (hostPart) return hostPart;
  if (database) return database;
  return EMPTY_VALUE;
}

export function connectionGroup(connection: Pick<ConnectionSummary, "groupPath">): string | null {
  const path = connection.groupPath.map((part) => part.trim()).filter(Boolean);
  return path.length > 0 ? path.join(" / ") : null;
}

/** Names shared by more than one connection need type/address shown prominently. */
export function duplicateNameIds(connections: readonly Pick<ConnectionSummary, "id" | "name">[]): Set<string> {
  const counts = new Map<string, number>();
  for (const connection of connections) {
    const key = connection.name.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const connection of connections) {
    if ((counts.get(connection.name.trim().toLowerCase()) ?? 0) > 1) duplicates.add(connection.id);
  }
  return duplicates;
}

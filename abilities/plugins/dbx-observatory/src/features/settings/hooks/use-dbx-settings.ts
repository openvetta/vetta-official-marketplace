import { useCallback, useEffect, useState } from "react";
import type { ConnectionsResponse, DbxSettings, ServiceFailure, SettingsUpdate } from "../../../../service/src/contract";
import { toFailure, type DbxApi } from "../../../domain/dbx-client";

export interface DbxSettingsState {
  settings: DbxSettings | null;
  connections: ConnectionsResponse | null;
  connectionsError: ServiceFailure | null;
  reading: boolean;
  saving: boolean;
  refresh: () => Promise<void>;
  update: (update: SettingsUpdate) => Promise<void>;
}

export function useDbxSettings(api: DbxApi, onSaveFailed: (error: unknown) => void): DbxSettingsState {
  const [settings, setSettings] = useState<DbxSettings | null>(null);
  const [connections, setConnections] = useState<ConnectionsResponse | null>(null);
  const [connectionsError, setConnectionsError] = useState<ServiceFailure | null>(null);
  const [reading, setReading] = useState(true);
  const [saving, setSaving] = useState(false);

  const read = useCallback(
    async (refresh: boolean): Promise<void> => {
      setReading(true);
      try {
        setConnections(await api.connections(refresh));
        setConnectionsError(null);
      } catch (error) {
        setConnections(null);
        setConnectionsError(toFailure(error));
      } finally {
        setReading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    api.settings().then(setSettings, (error: unknown) => setConnectionsError(toFailure(error)));
    void read(false);
  }, [api, read]);

  const update = async (change: SettingsUpdate): Promise<void> => {
    setSaving(true);
    try {
      setSettings(await api.updateSettings(change));
      if ("dbxMcpPath" in change) await read(true);
    } catch (error) {
      onSaveFailed(error);
    } finally {
      setSaving(false);
    }
  };

  return { settings, connections, connectionsError, reading, saving, refresh: () => read(true), update };
}

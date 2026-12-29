import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import {
  connectionSettings,
  type AlertEntry,
  type ConnectionEnvironment,
  type ConnectionSummary,
  type ObservatorySettings,
} from "../../../../service/src/contract";
import { duplicateNameIds } from "../../../shared/formatters/connection-format";
import { ConnectionRow } from "./connection-row";

interface ConnectionRailProps {
  connections: readonly ConnectionSummary[];
  settings: ObservatorySettings;
  selectedId: string | null;
  alerts: readonly AlertEntry[];
  saving: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  onEnvironment: (id: string, environment: ConnectionEnvironment) => void;
}

export function ConnectionRail({
  connections,
  settings,
  selectedId,
  alerts,
  saving,
  onSelect,
  onToggle,
  onEnvironment,
}: ConnectionRailProps): ReactElement {
  const { t } = useTranslation();
  const duplicates = duplicateNameIds(connections);

  return (
    <aside aria-label={t("rail.title")} className="flex min-w-0 flex-col gap-2">
      <div className="space-y-1 px-3">
        <h2 className="text-[13px] font-medium text-foreground">{t("rail.title")}</h2>
        <p className="text-[11px] leading-relaxed text-muted-foreground">{t("rail.envHint")}</p>
      </div>
      <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
        {connections.map((connection) => {
          const connectionMeta = connectionSettings(settings, connection.id);
          const connectionAlerts = alerts.filter((alert) => alert.connectionId === connection.id);
          return (
            <ConnectionRow
              key={connection.id}
              connection={connection}
              enabled={connectionMeta.enabled}
              environment={connectionMeta.environment}
              selected={connection.id === selectedId}
              duplicateName={duplicates.has(connection.id)}
              alerts={connectionAlerts}
              saving={saving}
              onSelect={() => onSelect(connection.id)}
              onToggle={(enabled) => onToggle(connection.id, enabled)}
              onEnvironment={(environment) => onEnvironment(connection.id, environment)}
            />
          );
        })}
      </ul>
    </aside>
  );
}

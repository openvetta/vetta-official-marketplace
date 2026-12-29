import { useTranslation } from "@vetta-org/plugin-sdk";
import { Switch } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type {
  AlertEntry,
  ConnectionEnvironment,
  ConnectionStatus,
  ConnectionSummary,
} from "../../../../service/src/contract";
import { connectionAddress, connectionGroup, connectionTypeLabel } from "../../../shared/formatters/connection-format";
import { failureText } from "../../../shared/i18n/failure-copy";
import { StatusDot, type StatusTone } from "../../../shared/components/status-dot";
import { EnvironmentChoice } from "./environment-choice";

interface ConnectionRowProps {
  connection: ConnectionSummary;
  enabled: boolean;
  environment: ConnectionEnvironment;
  selected: boolean;
  duplicateName: boolean;
  alerts: readonly AlertEntry[];
  saving: boolean;
  onSelect: () => void;
  onToggle: (enabled: boolean) => void;
  onEnvironment: (environment: ConnectionEnvironment) => void;
}

function statusMeta(
  connection: ConnectionSummary,
  enabled: boolean,
): { tone: StatusTone; key: string } {
  if (!connection.supported) return { tone: "muted", key: "rail.status.unsupported" };
  if (!enabled) return { tone: "muted", key: "rail.status.disabled" };
  const status: ConnectionStatus = connection.status;
  if (status === "connected") return { tone: "ok", key: "rail.status.connected" };
  if (status === "error") return { tone: "error", key: "rail.status.error" };
  return { tone: "active", key: "rail.status.unknown" };
}

export function ConnectionRow({
  connection,
  enabled,
  environment,
  selected,
  duplicateName,
  alerts,
  saving,
  onSelect,
  onToggle,
  onEnvironment,
}: ConnectionRowProps): ReactElement {
  const { t } = useTranslation();
  const typeLabel = connectionTypeLabel(connection);
  const address = connectionAddress(connection);
  const group = connectionGroup(connection);
  const uniqueLabel = duplicateName ? `${connection.name} (${typeLabel}, ${address})` : connection.name;
  const status = statusMeta(connection, enabled);
  const firing = alerts.filter((alert) => alert.state === "firing").length;

  return (
    <li
      className={`min-w-[16rem] shrink-0 rounded-xl px-3 py-3 transition-colors lg:min-w-0 lg:shrink ${
        selected ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.035]"
      }`}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="flex w-full items-start gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-foreground">{connection.name}</span>
            <span className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {typeLabel}
            </span>
            {firing > 0 ? (
              <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                {t("rail.alertCount", { count: firing })}
              </span>
            ) : null}
          </span>
          <span
            className={`mt-0.5 block truncate text-[11px] ${
              duplicateName ? "text-foreground/70" : "text-muted-foreground"
            }`}
          >
            {address}
          </span>
          {group ? (
            <span className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground">
              <span aria-hidden="true" className="icon-[solar--layers-linear] size-3 shrink-0" />
              {group}
            </span>
          ) : null}
          <span
            className={`mt-1 flex items-center gap-1.5 text-[11px] ${
              connection.status === "error" && enabled ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            <StatusDot tone={status.tone} />
            <span className="min-w-0">
              {t(status.key)}
              {connection.status === "error" && enabled && connection.lastError
                ? ` · ${failureText(connection.lastError.code, t)}`
                : ""}
            </span>
          </span>
        </span>
      </button>

      {connection.supported ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 pl-[18px]">
          <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Switch
              size="sm"
              checked={enabled}
              disabled={saving}
              aria-label={t("rail.watch", { name: uniqueLabel })}
              onCheckedChange={onToggle}
            />
            <span>{t("rail.watchLabel")}</span>
          </label>
          {enabled ? (
            <EnvironmentChoice value={environment} disabled={saving} onChange={onEnvironment} />
          ) : null}
        </div>
      ) : (
        <p className="mt-2 pl-[18px] text-[11px] leading-relaxed text-muted-foreground/80">
          {t("rail.unsupportedReason", { type: typeLabel })}
        </p>
      )}
    </li>
  );
}

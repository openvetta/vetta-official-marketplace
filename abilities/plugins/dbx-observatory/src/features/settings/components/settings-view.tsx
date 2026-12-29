import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Input, INPUT_FILL_CLASS, Switch } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { DbxApi } from "../../../domain/dbx-client";
import { EngineBadge } from "../../../shared/components/engine-badge";
import { failureCopy } from "../../../shared/i18n/failure-copy";
import { useDbxSettings } from "../hooks/use-dbx-settings";

interface SettingsViewProps {
  api: DbxApi;
  onSaveFailed: (error: unknown) => void;
}

export function SettingsView({ api, onSaveFailed }: SettingsViewProps): ReactElement {
  const { t } = useTranslation();
  const { settings, connections, connectionsError, reading, saving, refresh, update } = useDbxSettings(api, onSaveFailed);
  const [pathDraft, setPathDraft] = useState<string | null>(null);
  const savedPath = settings?.dbxMcpPath ?? "";
  const autoRun = settings?.autoRunConnectionIds ?? [];
  const problem = connectionsError ? failureCopy(connectionsError, t) : null;

  const commitPath = (): void => {
    if (pathDraft === null) return;
    const next = pathDraft.trim();
    setPathDraft(null);
    if (next !== savedPath) void update({ dbxMcpPath: next || null });
  };

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-3xl px-6 py-6 text-foreground">
        <SettingSection section={{ id: "dbx-connection", title: t("settings.dbx") }}>
          <SettingRow title={t("settings.status")} border={false}>
            <div className="flex items-center gap-3 text-[12px]">
              <span role="status" className={problem ? "text-destructive" : "text-muted-foreground"}>
                {reading ? t("settings.reading") : problem ? problem.title : t("settings.connected", { version: connections?.dbxMcp.version ?? "?" })}
              </span>
              <Button type="button" variant="field" size="sm" disabled={reading} onClick={() => void refresh()}>{t("settings.refresh")}</Button>
            </div>
          </SettingRow>
          <SettingRow title={t("settings.path")} description={t("settings.pathHint")} border={false}>
            <Input
              aria-label={t("settings.path")}
              className={`h-7 w-72 max-w-full text-[12px] ${INPUT_FILL_CLASS}`}
              placeholder={connections?.dbxMcp.path ?? t("settings.pathPlaceholder")}
              value={pathDraft ?? savedPath}
              disabled={saving || !settings}
              onChange={(event) => setPathDraft(event.target.value)}
              onBlur={commitPath}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </SettingRow>
          {problem?.detail ? <p className="px-4 pb-3 text-[12px] text-muted-foreground">{problem.detail}</p> : null}
        </SettingSection>

        <SettingSection section={{ id: "dbx-writes", title: t("settings.writes") }}>
          <p className="px-4 pb-1 pt-3 text-[12px] leading-relaxed text-muted-foreground">{t("settings.writesHint")}</p>
          {connections?.connections.map((connection) => (
            <SettingRow
              key={connection.id}
              title={connection.name}
              description={[connection.dbType, connection.host, connection.database].filter(Boolean).join(" · ")}
              icon={<EngineBadge type={connection.dbType} />}
              border={false}
            >
              <Switch
                size="sm"
                aria-label={t("settings.autoRun", { name: connection.name })}
                checked={autoRun.includes(connection.id)}
                disabled={saving || !settings}
                onCheckedChange={(checked) =>
                  void update({
                    autoRunConnectionIds: checked ? [...autoRun, connection.id] : autoRun.filter((id) => id !== connection.id),
                  })
                }
              />
            </SettingRow>
          ))}
          {connections?.connections.length === 0 ? <p className="px-4 pb-4 text-[12px] text-muted-foreground">{t("settings.noConnections")}</p> : null}
        </SettingSection>
        <p className="px-4 pt-3 text-[12px] leading-relaxed text-muted-foreground">{t("settings.permissionHint")}</p>
      </div>
    </div>
  );
}

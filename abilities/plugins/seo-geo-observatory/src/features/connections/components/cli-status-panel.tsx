import { useTranslation, type PluginCliProviderStatus } from "@vetta-org/plugin-sdk";
import { SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import type { CliToolStatus } from "../../../domain/observatory-types";
import { StatusDot } from "../../../shared/components/status-dot";

export interface CliStatusPanelProps {
  statuses: CliToolStatus[];
  providerStatuses: Record<string, PluginCliProviderStatus>;
  busy: boolean;
  onRescan: () => void;
  onInstall: (providerId: string) => void;
}

const CLI_ROLES: Record<CliToolStatus["command"], string> = {
  lighthouse: "Local Chrome Lighthouse audits (optional, host-managed install)",
  wrangler: "Cloudflare Workers / Pages local CLI (optional, host-managed install)",
  gcloud: "Reuse local Google Cloud ADC token for GSC",
  curl: "Sends text/plain payloads to Baidu Normal Push API",
  gsc: "Optional community Google Search Console CLI",
  cf: "Cloudflare CLI",
};

const CLI_ORDER: CliToolStatus["command"][] = ["lighthouse", "wrangler", "gcloud", "curl"];

function phaseLabel(phase: string, t: (key: string) => string): string {
  switch (phase) {
    case "ready":
      return t("connections.cliReady");
    case "missing":
      return t("connections.cliMissing");
    case "installing":
      return t("connections.cliInstalling");
    case "verifying":
      return t("connections.cliVerifying");
    case "checking":
      return t("connections.cliChecking");
    case "disabled":
      return t("connections.cliDisabled");
    case "failed":
      return t("connections.cliFailed");
    default:
      return "—";
  }
}

export function CliStatusPanel({ statuses, providerStatuses, busy, onRescan, onInstall }: CliStatusPanelProps) {
  const { t } = useTranslation();
  const byCommand = new Map(statuses.map((s) => [s.command, s]));
  const displayList: CliToolStatus[] =
    statuses.length > 0
      ? CLI_ORDER.map((command) => byCommand.get(command)).filter((s): s is CliToolStatus => Boolean(s))
      : CLI_ORDER.map((command) => ({ command, available: false, checkedAt: "" }));

  return (
    <SettingSection
      section={{ id: "local-cli" }}
      title={
        <div className="flex items-center justify-between gap-2">
          <span>{t("connections.cliTitle")}</span>
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onRescan}>
            {busy ? t("connections.scanning") : t("connections.probeCli")}
          </Button>
        </div>
      }
      description={t("connections.cliDesc")}
    >
      {displayList.map((item, idx) => {
        const live = providerStatuses[item.command];
        const phase = live?.phase ?? item.phase;
        const available = phase === "ready" || (phase === undefined && item.available);
        const version = live?.version ?? item.version;
        const detail =
          live?.message ??
          (phase && phase !== "ready" ? phaseLabel(phase, t) : (item.detail ?? CLI_ROLES[item.command]));
        return (
          <SettingRow
            key={item.command}
            title={item.command}
            description={version ?? detail}
            border={idx < displayList.length - 1}
          >
            <div className="flex items-center gap-2">
              {phase === "missing" ? (
                <Button type="button" variant="field" size="xs" disabled={busy} onClick={() => onInstall(item.command)}>
                  {t("connections.cliInstall")}
                </Button>
              ) : null}
              <StatusDot
                label={
                  available
                    ? t("connections.cliReady")
                    : phase
                      ? phaseLabel(phase, t)
                      : item.checkedAt
                        ? item.reason ?? t("connections.cliMissing")
                        : "—"
                }
                tone={available ? "success" : phase === "installing" || phase === "verifying" ? "info" : "neutral"}
              />
            </div>
          </SettingRow>
        );
      })}
    </SettingSection>
  );
}

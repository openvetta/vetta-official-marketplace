import { useEffect, useState } from "react";
import { useTranslation, type PluginCliProviderStatus, type PluginConnectionStatus, type PluginFsGrant } from "@vetta-org/plugin-sdk";
import { MotionSelect, SettingRow, SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import { Button, INPUT_FILL_CLASS, Input, Switch, cn } from "@vetta-org/ui";
import type { CliToolStatus, KnownWorkspaceProject, SiteConnections, SiteProfile } from "../../../domain/observatory-types";
import type { GuidedSetupFocus } from "../../../services/agent-handoff-service";
import { buildConsoleDeepLinks } from "../../../services/baidu-provider";
import { StatusDot } from "../../../shared/components/status-dot";
import { CliStatusPanel } from "./cli-status-panel";
import { SecretKeyRow } from "./secret-key-row";

export interface ConnectionSecretsDraft {
  googleServiceAccountJson?: string;
  googleOAuthToken?: string;
  googlePsiApiKey?: string;
  bingApiKey?: string;
  baiduPushToken?: string;
  cloudflareApiToken?: string;
}

export interface ConnectionsWorkspaceProps {
  site: SiteProfile;
  knownProjects: KnownWorkspaceProject[];
  grants: readonly PluginFsGrant[];
  cliStatuses: CliToolStatus[];
  cliProviderStatuses: Record<string, PluginCliProviderStatus>;
  oauthStatus: PluginConnectionStatus | null;
  busyCli: boolean;
  busySave: boolean;
  busyOauth: boolean;
  onSave: (
    connections: SiteConnections,
    secrets: ConnectionSecretsDraft,
    repoRootPath: string,
    repoGrantId?: string | null,
  ) => Promise<void> | void;
  onDiscoverCfZone: (apiToken: string) => Promise<{ id: string; name: string; accountId?: string } | null>;
  onStartGuidedSetup: (focus: GuidedSetupFocus) => void;
  onPickDirectory: () => Promise<{ path: string; grantId: string } | null>;
  onScanCli: () => void;
  onInstallCli: (providerId: string) => void;
  onConnectOAuth: (clientId?: string, clientSecret?: string) => void;
  onDisconnectOAuth: () => void;
  onOpenExternal: (url: string) => void;
}

const NO_PROJECT_VALUE = "__none__";
const CUSTOM_PROJECT_VALUE = "__custom__";

export function ConnectionsWorkspace({
  site,
  knownProjects,
  grants,
  cliStatuses,
  cliProviderStatuses,
  oauthStatus,
  busyCli,
  busySave,
  busyOauth,
  onSave,
  onDiscoverCfZone,
  onStartGuidedSetup,
  onPickDirectory,
  onScanCli,
  onInstallCli,
  onConnectOAuth,
  onDisconnectOAuth,
  onOpenExternal,
}: ConnectionsWorkspaceProps) {
  const { t, locale } = useTranslation();
  const isZh = locale.startsWith("zh");

  const [repoPath, setRepoPath] = useState(site.repoBinding?.rootPath ?? "");
  const [repoGrantId, setRepoGrantId] = useState<string | null>(site.repoBinding?.grantId ?? null);
  const [picking, setPicking] = useState(false);
  const [gscSiteUrl, setGscSiteUrl] = useState(site.connections.google?.siteUrl ?? `sc-domain:${site.domain}`);
  const [gscAuthMode, setGscAuthMode] = useState<"service-account" | "oauth-token" | "gcloud-adc" | "oauth">(
    site.connections.google?.authMode ?? "service-account",
  );
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [bingSiteUrl, setBingSiteUrl] = useState(site.connections.bing?.siteUrl ?? site.primaryUrl);
  const [indexNowKey, setIndexNowKey] = useState(site.connections.bing?.indexNowKey ?? "");
  const [baiduSite, setBaiduSite] = useState(site.connections.baidu?.site ?? site.primaryUrl);
  const [cfZoneId, setCfZoneId] = useState(site.connections.cloudflare?.zoneId ?? "");
  const [cfAccountId, setCfAccountId] = useState(site.connections.cloudflare?.accountId ?? "");
  const [cfBotMgmt, setCfBotMgmt] = useState(Boolean(site.connections.cloudflare?.hasBotManagement));

  useEffect(() => {
    setRepoPath(site.repoBinding?.rootPath ?? "");
    setRepoGrantId(site.repoBinding?.grantId ?? null);
    setGscSiteUrl(site.connections.google?.siteUrl ?? `sc-domain:${site.domain}`);
    setGscAuthMode(site.connections.google?.authMode ?? "service-account");
    setBingSiteUrl(site.connections.bing?.siteUrl ?? site.primaryUrl);
    setIndexNowKey(site.connections.bing?.indexNowKey ?? "");
    setBaiduSite(site.connections.baidu?.site ?? site.primaryUrl);
    setCfZoneId(site.connections.cloudflare?.zoneId ?? "");
    setCfAccountId(site.connections.cloudflare?.accountId ?? "");
    setCfBotMgmt(Boolean(site.connections.cloudflare?.hasBotManagement));
  }, [site]);

  const buildConnections = (
    overrides?: Partial<ConnectionSecretsDraft>,
    overrideCfZone?: { id: string; accountId?: string },
  ): SiteConnections => ({
    google: gscSiteUrl.trim()
      ? {
          siteUrl: gscSiteUrl.trim(),
          kind: gscSiteUrl.trim().startsWith("sc-domain:") ? "domain" : "url-prefix",
          authMode: gscAuthMode,
          hasServiceAccount: Boolean(overrides?.googleServiceAccountJson || site.connections.google?.hasServiceAccount),
          hasOAuthToken: Boolean(overrides?.googleOAuthToken || site.connections.google?.hasOAuthToken),
          hasPsiApiKey: Boolean(overrides?.googlePsiApiKey || site.connections.google?.hasPsiApiKey),
        }
      : undefined,
    bing:
      bingSiteUrl.trim() || indexNowKey.trim()
        ? {
            siteUrl: bingSiteUrl.trim() || site.primaryUrl,
            hasApiKey: Boolean(overrides?.bingApiKey || site.connections.bing?.hasApiKey),
            indexNowKey: indexNowKey.trim() || undefined,
          }
        : undefined,
    baidu: baiduSite.trim()
      ? {
          site: baiduSite.trim(),
          hasPushToken: Boolean(overrides?.baiduPushToken || site.connections.baidu?.hasPushToken),
        }
      : undefined,
    cloudflare:
      (overrideCfZone?.id ?? cfZoneId.trim())
        ? {
            zoneId: overrideCfZone?.id ?? cfZoneId.trim(),
            accountId: overrideCfZone?.accountId ?? (cfAccountId.trim() || undefined),
            zoneName: site.domain,
            hasApiToken: Boolean(overrides?.cloudflareApiToken || site.connections.cloudflare?.hasApiToken),
            hasBotManagement: cfBotMgmt,
          }
        : undefined,
  });

  const handleSaveFields = () => {
    void onSave(buildConnections(), {}, repoPath.trim(), repoGrantId);
  };

  const handlePickDirectory = async () => {
    setPicking(true);
    try {
      const grant = await onPickDirectory();
      if (grant) {
        setRepoPath(grant.path);
        setRepoGrantId(grant.grantId);
      }
    } finally {
      setPicking(false);
    }
  };

  const projectValue = !repoPath
    ? NO_PROJECT_VALUE
    : knownProjects.some((p) => p.path === repoPath)
      ? repoPath
      : CUSTOM_PROJECT_VALUE;

  const projectOptions = [
    { value: NO_PROJECT_VALUE, label: t("dialog.projectNone") },
    ...knownProjects.map((p) => ({
      value: p.path,
      label: p.source === "vetta-project" && p.spaceId && p.spaceId !== "main" ? `${p.name}` : p.name,
    })),
    { value: CUSTOM_PROJECT_VALUE, label: t("dialog.projectManualToggle") },
  ];

  const currentGrant = repoGrantId ? grants.find((g) => g.grantId === repoGrantId) : undefined;
  const deepLinks = buildConsoleDeepLinks(site.domain, site.primaryUrl, cfAccountId || undefined, cfZoneId || undefined);

  return (
    <div className="space-y-2">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("tabs.connections")}</h1>
          <p className="text-[12px] text-muted-foreground">{t("connections.secretStoredHint")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => onStartGuidedSetup("all")}>
            {t("wizard.startAll")}
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={busySave} onClick={handleSaveFields}>
            {busySave ? t("connections.saving") : t("connections.save")}
          </Button>
        </div>
      </header>

      {/* Vetta Workspace Project Binding */}
      <SettingSection
        section={{ id: "project-binding" }}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>{t("dialog.projectPickerLabel")}</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => onStartGuidedSetup("repo")}>
              {t("dialog.projectAskAi")}
            </Button>
          </div>
        }
        description={t("dialog.projectPickerHint")}
      >
        <SettingRow title={t("dialog.projectPickerLabel")} border={projectValue === CUSTOM_PROJECT_VALUE || Boolean(currentGrant)}>
          <div className="flex items-center gap-2">
            <MotionSelect
              aria-label={t("dialog.projectPickerLabel")}
              value={projectValue}
              triggerClassName="min-w-[13rem]"
              onValueChange={(next) => {
                if (next === NO_PROJECT_VALUE) {
                  setRepoPath("");
                  setRepoGrantId(null);
                } else if (next === CUSTOM_PROJECT_VALUE) {
                  setRepoPath(repoPath || "/");
                } else {
                  setRepoPath(next);
                  setRepoGrantId(null);
                }
              }}
              options={projectOptions}
            />
            <Button type="button" variant="field" size="sm" disabled={picking} onClick={() => void handlePickDirectory()}>
              {picking ? t("dialog.pickingFolder") : t("dialog.pickFolder")}
            </Button>
          </div>
        </SettingRow>
        {projectValue === CUSTOM_PROJECT_VALUE ? (
          <SettingRow title={t("dialog.projectManualToggle")} border={Boolean(currentGrant)}>
            <Input
              value={repoPath}
              onChange={(e) => {
                setRepoPath(e.target.value);
                setRepoGrantId(null);
              }}
              placeholder={t("dialog.repoPathPlaceholder")}
              className={cn(INPUT_FILL_CLASS, "w-64 font-mono text-[12px]")}
            />
          </SettingRow>
        ) : null}
        {currentGrant ? (
          <SettingRow title={t("connections.grantLabel")} description={currentGrant.path} border={false}>
            <StatusDot
              label={currentGrant.available ? t("connections.grantActive") : t("connections.grantRevoked")}
              tone={currentGrant.available ? "success" : "warn"}
            />
          </SettingRow>
        ) : null}
      </SettingSection>

      {/* Cloudflare */}
      <SettingSection
        section={{ id: "conn-cloudflare" }}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>Cloudflare (GraphQL & AI Audit)</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => onStartGuidedSetup("cloudflare")}>
              {t("wizard.configureThis")}
            </Button>
          </div>
        }
      >
        <SecretKeyRow
          title="API Token"
          description="Account Analytics:Read + Zone:Read — automatically discovers Zone ID on save."
          placeholder="cf_..."
          configured={Boolean(site.connections.cloudflare?.hasApiToken)}
          onSave={async (token) => {
            let discovered: { id: string; accountId?: string } | undefined;
            if (!cfZoneId.trim()) {
              const found = await onDiscoverCfZone(token);
              if (found) {
                discovered = { id: found.id, accountId: found.accountId };
                setCfZoneId(found.id);
                if (found.accountId) setCfAccountId(found.accountId);
              }
            }
            await onSave(
              buildConnections({ cloudflareApiToken: token }, discovered),
              { cloudflareApiToken: token },
              repoPath.trim(),
              repoGrantId,
            );
          }}
        />
        <SettingRow title="Zone ID">
          <Input
            value={cfZoneId}
            onChange={(e) => setCfZoneId(e.target.value)}
            placeholder="32-char Zone ID"
            className={cn(INPUT_FILL_CLASS, "w-60 font-mono text-[12px]")}
          />
        </SettingRow>
        <SettingRow title="Account ID">
          <Input
            value={cfAccountId}
            onChange={(e) => setCfAccountId(e.target.value)}
            placeholder="Optional"
            className={cn(INPUT_FILL_CLASS, "w-60 font-mono text-[12px]")}
          />
        </SettingRow>
        <SettingRow title="Bot Management (Detection IDs)" border={false}>
          <Switch checked={cfBotMgmt} onCheckedChange={setCfBotMgmt} aria-label="Bot Management" />
        </SettingRow>
      </SettingSection>

      {/* Google Search Console + PSI / CrUX */}
      <SettingSection
        section={{ id: "conn-google" }}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>Google Search Console & PSI</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => onStartGuidedSetup("google")}>
              {t("wizard.configureThis")}
            </Button>
          </div>
        }
      >
        <SettingRow title="GSC Property" description="sc-domain:example.com or https://example.com/">
          <Input
            value={gscSiteUrl}
            onChange={(e) => setGscSiteUrl(e.target.value)}
            className={cn(INPUT_FILL_CLASS, "w-64 font-mono text-[12px]")}
          />
        </SettingRow>
        <SettingRow
          title="Auth Mode"
          description={gscAuthMode === "oauth" ? t("connections.oauthHint") : undefined}
          border={gscAuthMode === "oauth" || oauthStatus?.connected === true}
        >
          <MotionSelect
            aria-label="Auth Mode"
            value={gscAuthMode}
            triggerClassName="min-w-[11rem]"
            onValueChange={(v) => setGscAuthMode(v as "service-account" | "oauth-token" | "gcloud-adc" | "oauth")}
            options={[
              { value: "oauth", label: t("connections.authOAuth") },
              { value: "service-account", label: "Service Account JSON" },
              { value: "oauth-token", label: "OAuth Access Token" },
              { value: "gcloud-adc", label: "Local gcloud ADC" },
            ]}
          />
        </SettingRow>
        {gscAuthMode === "oauth" ? (
          <div className="space-y-0">
            <SettingRow title={t("connections.oauthStatusLabel")} border={!oauthStatus?.connected}>
              <div className="flex items-center gap-2">
                <StatusDot
                  label={
                    !oauthStatus
                      ? t("connections.oauthUnsupported")
                      : oauthStatus.connected && !oauthStatus.needsReauth
                        ? (oauthStatus.account ?? t("connections.oauthConnected"))
                        : oauthStatus.needsReauth
                          ? t("connections.oauthNeedsReauth")
                          : t("connections.notConfigured")
                  }
                  tone={oauthStatus?.connected && !oauthStatus.needsReauth ? "success" : oauthStatus?.needsReauth ? "warn" : "neutral"}
                />
                {oauthStatus?.connected ? (
                  <Button type="button" variant="ghost" size="xs" disabled={busyOauth} onClick={onDisconnectOAuth}>
                    {t("connections.oauthDisconnect")}
                  </Button>
                ) : null}
              </div>
            </SettingRow>
            {oauthStatus && !oauthStatus.configured ? (
              <SettingRow
                title={t("connections.oauthClientLabel")}
                description={t("connections.oauthClientHint", {
                  redirect: oauthStatus.redirectUri ?? "http://127.0.0.1",
                })}
                border={false}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={oauthClientId}
                    onChange={(e) => setOauthClientId(e.target.value)}
                    placeholder="Client ID"
                    className={cn(INPUT_FILL_CLASS, "w-44 font-mono text-[12px]")}
                  />
                  <Input
                    type="password"
                    autoComplete="off"
                    value={oauthClientSecret}
                    onChange={(e) => setOauthClientSecret(e.target.value)}
                    placeholder="Client Secret"
                    className={cn(INPUT_FILL_CLASS, "w-40 font-mono text-[12px]")}
                  />
                  <Button
                    type="button"
                    variant="field"
                    size="sm"
                    disabled={busyOauth || !oauthClientId.trim()}
                    onClick={() => onConnectOAuth(oauthClientId.trim(), oauthClientSecret.trim() || undefined)}
                  >
                    {busyOauth ? t("connections.oauthWaiting") : t("connections.oauthConnect")}
                  </Button>
                </div>
              </SettingRow>
            ) : oauthStatus ? (
              <SettingRow title={t("connections.oauthAccountLabel")} border={false}>
                <Button
                  type="button"
                  variant="field"
                  size="sm"
                  disabled={busyOauth}
                  onClick={() => onConnectOAuth()}
                >
                  {busyOauth
                    ? t("connections.oauthWaiting")
                    : oauthStatus.connected
                      ? t("connections.oauthReconnect")
                      : t("connections.oauthConnect")}
                </Button>
              </SettingRow>
            ) : null}
          </div>
        ) : gscAuthMode === "service-account" ? (
          <SecretKeyRow
            title="Service Account JSON"
            description="Encrypted in Vetta Secrets; RS256 JWT minted locally via WebCrypto."
            placeholder='{"client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
            configured={Boolean(site.connections.google?.hasServiceAccount)}
            multiline
            onSave={async (json) => {
              await onSave(
                buildConnections({ googleServiceAccountJson: json }),
                { googleServiceAccountJson: json },
                repoPath.trim(),
                repoGrantId,
              );
            }}
          />
        ) : gscAuthMode === "oauth-token" ? (
          <SecretKeyRow
            title="OAuth Access Token"
            placeholder="ya29...."
            configured={Boolean(site.connections.google?.hasOAuthToken)}
            onSave={async (tok) => {
              await onSave(
                buildConnections({ googleOAuthToken: tok }),
                { googleOAuthToken: tok },
                repoPath.trim(),
                repoGrantId,
              );
            }}
          />
        ) : null}
        <SecretKeyRow
          title="PageSpeed / CrUX API Key"
          description="Optional — free quota works without key; add key to unlock CrUX field CWV."
          placeholder="AIza..."
          configured={Boolean(site.connections.google?.hasPsiApiKey)}
          border={false}
          onSave={async (key) => {
            await onSave(
              buildConnections({ googlePsiApiKey: key }),
              { googlePsiApiKey: key },
              repoPath.trim(),
              repoGrantId,
            );
          }}
        />
      </SettingSection>

      {/* Bing & IndexNow */}
      <SettingSection
        section={{ id: "conn-bing" }}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>Bing Webmaster & IndexNow</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => onStartGuidedSetup("bing")}>
              {t("wizard.configureThis")}
            </Button>
          </div>
        }
      >
        <SettingRow title="Bing Site URL">
          <Input
            value={bingSiteUrl}
            onChange={(e) => setBingSiteUrl(e.target.value)}
            className={cn(INPUT_FILL_CLASS, "w-64 font-mono text-[12px]")}
          />
        </SettingRow>
        <SecretKeyRow
          title="Bing API Key"
          description="One Bing user API key covers all verified sites."
          placeholder="API Key"
          configured={Boolean(site.connections.bing?.hasApiKey)}
          onSave={async (key) => {
            await onSave(buildConnections({ bingApiKey: key }), { bingApiKey: key }, repoPath.trim(), repoGrantId);
          }}
        />
        <SettingRow title="IndexNow Key" description={`Host https://${site.domain}/{key}.txt`} border={false}>
          <Input
            value={indexNowKey}
            onChange={(e) => setIndexNowKey(e.target.value)}
            placeholder="8–128 char key"
            className={cn(INPUT_FILL_CLASS, "w-64 font-mono text-[12px]")}
          />
        </SettingRow>
      </SettingSection>

      {/* Baidu */}
      <SettingSection
        section={{ id: "conn-baidu" }}
        title={
          <div className="flex items-center justify-between gap-2">
            <span>{isZh ? "百度搜索资源平台" : "Baidu Search Resource"}</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => onStartGuidedSetup("baidu")}>
              {t("wizard.configureThis")}
            </Button>
          </div>
        }
      >
        <SettingRow title={isZh ? "百度验证站点 (site=)" : "Baidu Verified Site"}>
          <Input
            value={baiduSite}
            onChange={(e) => setBaiduSite(e.target.value)}
            className={cn(INPUT_FILL_CLASS, "w-64 font-mono text-[12px]")}
          />
        </SettingRow>
        <SecretKeyRow
          title={isZh ? "百度普通收录 Token" : "Baidu Push Token"}
          description="From ziyuan.baidu.com -> API Submission (token=)"
          placeholder="16-char token"
          configured={Boolean(site.connections.baidu?.hasPushToken)}
          border={false}
          onSave={async (tok) => {
            await onSave(buildConnections({ baiduPushToken: tok }), { baiduPushToken: tok }, repoPath.trim(), repoGrantId);
          }}
        />
      </SettingSection>

      <CliStatusPanel
        statuses={cliStatuses}
        providerStatuses={cliProviderStatuses}
        busy={busyCli}
        onRescan={onScanCli}
        onInstall={onInstallCli}
      />

      <SettingSection section={{ id: "console-links", title: t("connections.deepLinksTitle") }}>
        <div className="p-4 flex flex-wrap gap-2">
          {deepLinks.map((link) => (
            <Button key={link.id} type="button" variant="field" size="sm" onClick={() => onOpenExternal(link.url)}>
              <span>{isZh ? link.zhLabel : link.label}</span>
              <span className="icon-[solar--arrow-right-up-linear] size-3.5 text-muted-foreground" />
            </Button>
          ))}
        </div>
      </SettingSection>
    </div>
  );
}

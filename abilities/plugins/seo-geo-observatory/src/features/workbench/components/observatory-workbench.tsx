import { useEffect, useRef, useState } from "react";
import {
  useTranslation,
  type PluginCliProviderStatus,
  type PluginConnectionStatus,
  type PluginContext,
  type PluginWorkspaceViewProps,
} from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import { Button } from "@vetta-org/ui";
import type { ObservatoryStore } from "../../../domain/observatory-store";
import type { ScheduleTaskKey } from "../../../domain/schedule-settings";
import type {
  AuditFinding,
  BaiduConsoleSnapshot,
  GeoPromptItem,
  ObservatoryAlert,
  PushChannel,
  SiteConnections,
} from "../../../domain/observatory-types";
import {
  buildAlertInvestigationPrompt,
  buildFindingFixPrompt,
  buildGuidedSetupPrompt,
  handoffPromptToAgent,
  type GuidedSetupFocus,
} from "../../../services/agent-handoff-service";
import {
  installCliProvider,
  listCliStatuses,
  onCliProviderStatusChanged,
} from "../../../services/cli-provider-service";
import { discoverCloudflareZones, fetchCloudflareCrawlerRadar } from "../../../services/cloudflare-provider";
import { runGeoVisibilityProbe } from "../../../services/geo-probe-service";
import {
  authorizeGoogleOAuth,
  disconnectGoogleOAuth,
  getGoogleOAuthStatus,
  onGoogleOAuthStatusChanged,
} from "../../../services/oauth-connections";
import { inspectUrlAcrossEngines, pushUrlsMultiChannel, refreshSiteObservatory } from "../../../services/observatory-orchestrator";
import type { ObservatorySchedules } from "../../../services/observatory-scheduler";
import { auditLocalRepoSeo } from "../../../services/repo-audit-service";
import { runLiveSiteAudit } from "../../../services/safe-http-client";
import { EmptyStatePanel } from "../../../shared/components/empty-state-panel";
import { AuditWorkspace } from "../../audit/components/audit-workspace";
import { ConnectionsWorkspace, type ConnectionSecretsDraft } from "../../connections/components/connections-workspace";
import { CrawlerRadarWorkspace } from "../../crawler-radar/components/crawler-radar-workspace";
import { DiscoverabilityWorkspace } from "../../discoverability/components/discoverability-workspace";
import { GeoVisibilityLab } from "../../geo-lab/components/geo-visibility-lab";
import { OverviewDashboard } from "../../overview/components/overview-dashboard";
import { SchedulesWorkspace } from "../../schedules/components/schedules-workspace";
import { SearchPushWorkspace } from "../../search-push/components/search-push-workspace";
import { useObservatoryStore } from "../hooks/use-observatory-store";
import { AddSiteDialog, type EditorDialogState } from "./add-site-dialog";
import { SiteSwitcherMenu } from "./site-switcher-menu";

const WORKBENCH_TABS = ["overview", "audit", "searchPush", "crawlerRadar", "geoLab", "discoverability", "connections", "schedules"] as const;
type WorkbenchTab = (typeof WORKBENCH_TABS)[number];

function isWorkbenchTab(value: string | undefined): value is WorkbenchTab {
  return value !== undefined && (WORKBENCH_TABS as readonly string[]).includes(value);
}

export interface ObservatoryWorkbenchProps extends PluginWorkspaceViewProps {
  ctx: PluginContext;
  store: ObservatoryStore;
  schedules?: ObservatorySchedules;
}

export function ObservatoryWorkbench({ ctx, store, schedules, params, viewId }: ObservatoryWorkbenchProps) {
  const { t, locale } = useTranslation();
  const { state, loaded, activeSite, activeBrand, grants } = useObservatoryStore(store);

  const [tab, setTab] = useState<WorkbenchTab>(() => (isWorkbenchTab(params?.tab) ? params!.tab as WorkbenchTab : "overview"));
  const [dialog, setDialog] = useState<EditorDialogState | null>(null);
  const [busyAudit, setBusyAudit] = useState(false);
  const [busyRefresh, setBusyRefresh] = useState(false);
  const [busyPush, setBusyPush] = useState(false);
  const [busyInspect, setBusyInspect] = useState(false);
  const [busyRadar, setBusyRadar] = useState(false);
  const [busyProbe, setBusyProbe] = useState(false);
  const [busyCli, setBusyCli] = useState(false);
  const [busySave, setBusySave] = useState(false);
  const [busyRepo, setBusyRepo] = useState(false);
  const [busyOauth, setBusyOauth] = useState(false);
  const [inspectOutput, setInspectOutput] = useState<Record<string, unknown> | null>(null);
  const [oauthStatus, setOauthStatus] = useState<PluginConnectionStatus | null>(null);
  const [cliProviderStatuses, setCliProviderStatuses] = useState<Record<string, PluginCliProviderStatus>>({});

  const knownProjects = store.getKnownProjects();

  // Deep links: `ctx.ui.openWorkspaceView(id, { params: { site, tab } })` / notification clicks
  const appliedParamsRef = useRef("");
  useEffect(() => {
    if (!loaded || !params) return;
    const signature = `${params.site ?? ""}|${params.tab ?? ""}`;
    if (!signature || signature === appliedParamsRef.current) return;
    appliedParamsRef.current = signature;
    if (params.site) {
      const site = store.findSiteByIdOrUrl(params.site);
      if (site && site.id !== store.getActiveSite()?.id) {
        void store.selectSite(site.id);
      }
    }
    if (isWorkbenchTab(params.tab)) {
      setTab(params.tab);
    }
  }, [loaded, params, store]);

  // Live OAuth connection status from `ctx.connections`
  useEffect(() => {
    let cancelled = false;
    void getGoogleOAuthStatus(ctx).then((status) => {
      if (!cancelled) setOauthStatus(status);
    });
    const listener = onGoogleOAuthStatusChanged(ctx, (status) => setOauthStatus(status));
    return () => {
      cancelled = true;
      listener?.dispose();
    };
  }, [ctx]);

  useEffect(() => {
    const totalAlerts = Object.values(state.snapshots).reduce((sum, s) => sum + s.alerts.length, 0);
    ctx.ui.setWorkspaceViewBadge(
      viewId,
      totalAlerts > 0 ? { kind: "count", count: totalAlerts, tone: "warning" } : null,
    );
  }, [ctx, state.snapshots, viewId]);

  const handleStartGuidedSetup = (focus: GuidedSetupFocus = "all") => {
    const prompt = buildGuidedSetupPrompt({ locale, site: activeSite, focus });
    const preferredCwd = activeSite?.repoBinding?.rootPath ?? knownProjects[0]?.path;
    void handoffPromptToAgent(ctx, prompt, preferredCwd);
  };

  useEffect(() => {
    ctx.ui.setWorkspaceViewHeader(viewId, {
      hideTitle: true,
      left: (
        <div className="no-drag flex items-center gap-1">
          <SiteSwitcherMenu
            brands={state.brands}
            sites={state.sites}
            snapshots={state.snapshots}
            activeBrand={activeBrand}
            activeSite={activeSite}
            onSelectSite={(id) => void store.selectSite(id)}
            onSelectBrand={(id) => void store.selectBrand(id)}
            onAddSite={() => setDialog({ mode: "add-site" })}
            onAddBrand={() => setDialog({ mode: "add-brand" })}
            onEditSite={(site) => setDialog({ mode: "edit-site", site })}
            onEditBrand={(brand) => setDialog({ mode: "edit-brand", brand })}
            onDeleteSite={(id) => void store.deleteSite(id)}
            onDeleteBrand={(id) => void store.deleteBrand(id)}
          />
        </div>
      ),
      right: (
        <div className="no-drag flex items-center gap-1.5">
          <Button type="button" variant="ghost" size="sm" onClick={() => handleStartGuidedSetup("all")}>
            <span className="icon-[solar--magic-stick-3-linear] size-3.5" aria-hidden />
            <span>{t("switcher.aiSetup")}</span>
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => setDialog({ mode: "add-site" })}>
            + {t("switcher.addSite")}
          </Button>
        </div>
      ),
    });
    return () => {
      ctx.ui.setWorkspaceViewHeader(viewId, null);
    };
  });

  const handleRunAudit = async () => {
    if (!activeSite) return;
    setBusyAudit(true);
    try {
      const run = await runLiveSiteAudit(ctx, activeSite.id, activeSite.primaryUrl);
      await store.recordAuditRun(run);
      ctx.ui.notify({
        message: `${activeSite.domain}: SEO ${run.seoScore} / GEO ${run.geoScore}`,
        variant: "success",
        openView: { viewId, params: { site: activeSite.id, tab: "audit" } },
      });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.auditFailed"), error });
    } finally {
      setBusyAudit(false);
    }
  };

  const handleRunSchedule = async (key: ScheduleTaskKey) => {
    if (!schedules) return;
    try {
      if (!(await schedules.runNow(key))) {
        ctx.ui.notify({ message: t("overview.refreshInProgress"), variant: "info" });
      }
    } catch (error) {
      ctx.ui.notify({ message: t(key === "audit" ? "errors.auditFailed" : "errors.refreshFailed"), error });
    }
  };

  const handleRefreshAll = async () => {
    if (!activeSite) return;
    setBusyRefresh(true);
    try {
      if (schedules?.available) {
        const started = await schedules.runNow("refresh");
        if (!started) {
          ctx.ui.notify({ message: t("overview.refreshInProgress"), variant: "info" });
        }
      } else {
        await refreshSiteObservatory(ctx, store, activeSite);
        ctx.ui.notify({ message: `${activeSite.domain} ✓`, variant: "success" });
      }
    } catch (error) {
      ctx.ui.notify({ message: t("errors.refreshFailed"), error });
    } finally {
      setBusyRefresh(false);
    }
  };

  const handleCheckRepo = async () => {
    if (!activeSite?.repoBinding?.rootPath) return;
    setBusyRepo(true);
    try {
      const report = await auditLocalRepoSeo(ctx, activeSite.repoBinding.rootPath);
      await store.saveRepoReport(activeSite.id, report);
      ctx.ui.notify({
        message: `${report.totalFilesScanned} files · ${report.issues.length} issue(s)`,
        variant: "info",
      });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.auditFailed"), error });
    } finally {
      setBusyRepo(false);
    }
  };

  const handlePushUrls = async (urls: string[], channels: PushChannel[]) => {
    if (!activeSite) return;
    setBusyPush(true);
    try {
      const records = await pushUrlsMultiChannel(ctx, store, activeSite, urls, channels);
      const okCount = records.filter((r) => r.status === "ok" || r.status === "partial").length;
      ctx.ui.notify({
        message: `${okCount}/${records.length} channel(s) succeeded`,
        variant: okCount > 0 ? "success" : "warning",
      });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.pushFailed"), error });
    } finally {
      setBusyPush(false);
    }
  };

  const handleInspectUrl = async (url: string) => {
    if (!activeSite) return;
    setBusyInspect(true);
    try {
      const res = await inspectUrlAcrossEngines(ctx, store, activeSite, url);
      setInspectOutput(res);
    } catch (error) {
      ctx.ui.notify({ message: t("errors.refreshFailed"), error });
    } finally {
      setBusyInspect(false);
    }
  };

  const handleRefreshRadar = async (windowHours: number) => {
    if (!activeSite?.connections.cloudflare?.zoneId) return;
    setBusyRadar(true);
    try {
      const token = await store.getSecret(activeSite.id, "cloudflare.apiToken");
      if (!token) throw new Error("Cloudflare API token is missing.");
      // Cloudflare tokens are user-provided API tokens, not OAuth; read from ctx.secrets
      const slice = await fetchCloudflareCrawlerRadar(ctx, activeSite.connections.cloudflare, token, windowHours);
      await store.saveObservatorySnapshot(activeSite.id, { cloudflare: slice });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.refreshFailed"), error });
    } finally {
      setBusyRadar(false);
    }
  };

  const handleRunGeoProbe = async (prompts: GeoPromptItem[], modelKey: string | null) => {
    if (!activeBrand) return;
    setBusyProbe(true);
    try {
      const brandSites = state.sites.filter((s) => s.brandId === activeBrand.id);
      const results = [];
      for (const item of prompts) {
        results.push(await runGeoVisibilityProbe(ctx, activeBrand, brandSites, item, modelKey));
      }
      await store.appendGeoProbes(activeBrand.id, results);
      ctx.ui.notify({
        message: `${results.length} GEO probe(s) finished`,
        variant: "success",
      });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.probeFailed"), error });
    } finally {
      setBusyProbe(false);
    }
  };

  const handleSaveConnections = async (
    connections: SiteConnections,
    secrets: ConnectionSecretsDraft,
    repoRootPath: string,
    repoGrantId?: string | null,
  ) => {
    if (!activeSite) return;
    setBusySave(true);
    try {
      if (secrets.googleServiceAccountJson) {
        await store.setSecret(activeSite.id, "google.serviceAccountJson", secrets.googleServiceAccountJson);
      }
      if (secrets.googleOAuthToken) {
        await store.setSecret(activeSite.id, "google.oauthAccessToken", secrets.googleOAuthToken);
      }
      if (secrets.googlePsiApiKey) {
        await store.setSecret(activeSite.id, "google.psiApiKey", secrets.googlePsiApiKey);
      }
      if (secrets.bingApiKey) {
        await store.setSecret(activeSite.id, "bing.apiKey", secrets.bingApiKey);
      }
      if (secrets.baiduPushToken) {
        await store.setSecret(activeSite.id, "baidu.pushToken", secrets.baiduPushToken);
      }
      if (secrets.cloudflareApiToken) {
        await store.setSecret(activeSite.id, "cloudflare.apiToken", secrets.cloudflareApiToken);
      }
      await store.updateSiteConnections(activeSite.id, connections, repoRootPath, repoGrantId);
      if (repoRootPath.trim()) {
        await store.recordKnownProject(repoRootPath.trim());
      }
      ctx.ui.notify({ message: `${activeSite.domain} ✓`, variant: "success" });
    } catch (error) {
      ctx.ui.notify({ message: t("errors.saveFailed"), error });
    } finally {
      setBusySave(false);
    }
  };

  const handlePickDirectory = async (): Promise<{ path: string; grantId: string } | null> => {
    if (typeof ctx.fs?.pickDirectory !== "function") {
      ctx.ui.notify({ message: t("connections.pickerUnsupported"), variant: "warning" });
      return null;
    }
    try {
      const grant = await ctx.fs.pickDirectory({
        access: "read",
        defaultPath: activeSite?.repoBinding?.rootPath,
      });
      if (!grant) return null;
      await store.refreshGrants();
      await store.recordKnownProject(grant.path, grant.name);
      return { path: grant.path, grantId: grant.grantId };
    } catch (error) {
      ctx.ui.notify({ message: t("errors.saveFailed"), error });
      return null;
    }
  };

  const handleConnectOAuth = async (clientId?: string, clientSecret?: string) => {
    if (!activeSite) return;
    setBusyOauth(true);
    try {
      const status = await authorizeGoogleOAuth(ctx, { clientId, clientSecret });
      setOauthStatus(status);
      const current = activeSite.connections.google;
      const siteUrl = current?.siteUrl || `sc-domain:${activeSite.domain}`;
      await store.updateSiteConnections(activeSite.id, {
        ...activeSite.connections,
        google: {
          siteUrl,
          kind: siteUrl.startsWith("sc-domain:") ? "domain" : "url-prefix",
          authMode: "oauth",
          hasServiceAccount: current?.hasServiceAccount,
          hasOAuthToken: current?.hasOAuthToken,
          hasPsiApiKey: current?.hasPsiApiKey,
        },
      });
      ctx.ui.notify({
        message: status.account ? `Google Search Console: ${status.account}` : t("connections.oauthConnected"),
        variant: "success",
      });
    } catch (error) {
      ctx.ui.notify({ message: t("connections.oauthFailed"), error });
    } finally {
      setBusyOauth(false);
    }
  };

  const handleDisconnectOAuth = async () => {
    setBusyOauth(true);
    try {
      await disconnectGoogleOAuth(ctx);
      setOauthStatus(await getGoogleOAuthStatus(ctx));
    } catch (error) {
      ctx.ui.notify({ message: t("connections.oauthFailed"), error });
    } finally {
      setBusyOauth(false);
    }
  };

  const handleScanCli = async () => {
    setBusyCli(true);
    try {
      const statuses = await listCliStatuses(ctx);
      await store.saveCliStatuses(statuses);
      setCliProviderStatuses({});
    } catch (error) {
      ctx.ui.notify({ message: t("errors.refreshFailed"), error });
    } finally {
      setBusyCli(false);
    }
  };

  const handleInstallCli = async (providerId: string) => {
    setBusyCli(true);
    const listener = onCliProviderStatusChanged(ctx, (status) => {
      setCliProviderStatuses((prev) => ({ ...prev, [status.providerId]: status }));
    });
    try {
      await installCliProvider(ctx, providerId);
    } catch (error) {
      ctx.ui.notify({ message: t("errors.refreshFailed"), error });
    } finally {
      listener?.dispose();
      try {
        const statuses = await listCliStatuses(ctx);
        await store.saveCliStatuses(statuses);
      } catch {
        // keep previous statuses when rescan fails
      }
      setCliProviderStatuses({});
      setBusyCli(false);
    }
  };

  const handleFixFinding = (finding: AuditFinding) => {
    if (!activeSite) return;
    const prompt = buildFindingFixPrompt(activeSite, finding);
    void handoffPromptToAgent(ctx, prompt, activeSite.repoBinding?.rootPath ?? knownProjects[0]?.path);
  };

  const handleInvestigateAlert = (alert: ObservatoryAlert) => {
    if (!activeSite) return;
    const prompt = buildAlertInvestigationPrompt(activeSite, alert);
    void handoffPromptToAgent(ctx, prompt, activeSite.repoBinding?.rootPath ?? knownProjects[0]?.path);
  };

  const handleOpenExternal = (url: string) => {
    if (ctx.permissions.has("shell.openExternal")) {
      void ctx.ui.openExternal(url);
    }
  };

  const activeAuditRuns = activeSite ? (state.auditRuns[activeSite.id] ?? []) : [];
  const activeSnapshot = activeSite ? state.snapshots[activeSite.id] : undefined;
  const activeBrandProbes = activeBrand ? (state.geoProbes[activeBrand.id] ?? []) : [];
  const activeAlertCount = activeSnapshot?.alerts.length ?? 0;

  return (
    <div className="h-full w-full overflow-y-auto bg-background text-foreground">
      <div className="mx-auto w-full max-w-5xl px-8 pt-5 pb-20 sm:px-10">
        <div className="sticky top-0 z-20 -mx-4 mb-9 flex flex-wrap items-center justify-between gap-3 bg-background/85 px-4 py-3 backdrop-blur-md">
          <SegmentedControl<WorkbenchTab>
            value={tab}
            onChange={setTab}
            items={[
              { key: "overview", label: t("tabs.overview"), badge: activeAlertCount > 0 ? activeAlertCount : undefined },
              { key: "audit", label: t("tabs.audit") },
              { key: "searchPush", label: t("tabs.searchPush") },
              { key: "crawlerRadar", label: t("tabs.crawlerRadar") },
              { key: "geoLab", label: t("tabs.geoLab") },
              { key: "discoverability", label: t("tabs.discoverability") },
              { key: "connections", label: t("tabs.connections") },
              { key: "schedules", label: t("tabs.schedules") },
            ]}
          />
          {activeSite ? (
            <span className="hidden shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground md:inline-flex">
              <span className="size-1.5 rounded-full bg-primary/70" aria-hidden />
              {activeSite.domain}
            </span>
          ) : null}
        </div>

        <div className="min-h-[50vh]">
          {tab === "schedules" ? (
            schedules?.available ? (
              <SchedulesWorkspace
                schedules={schedules}
                settings={state.scheduleSettings}
                siteCount={state.sites.length}
                onChange={(key, setting) => void store.updateScheduleSetting(key, setting)}
                onRunNow={(key) => void handleRunSchedule(key)}
              />
            ) : (
              <EmptyStatePanel
                iconClass="icon-[solar--clock-circle-linear]"
                title={t("schedule.unavailableTitle")}
                description={t("schedule.unavailableDesc")}
              />
            )
          ) : !activeSite && tab !== "geoLab" && tab !== "discoverability" ? (
            <EmptyStatePanel
              iconClass="icon-[solar--radar-2-linear]"
              title={t("wizard.emptyTitle")}
              description={t("wizard.emptyDesc")}
              action={
                <>
                  <Button type="button" variant="primary" size="sm" onClick={() => handleStartGuidedSetup("all")}>
                    {t("wizard.emptyAiCta")}
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setDialog({ mode: "add-site" })}>
                    {t("wizard.emptyManualCta")}
                  </Button>
                </>
              }
            />
          ) : tab === "overview" && activeSite ? (
            <OverviewDashboard
              brand={activeBrand}
              site={activeSite}
              latestAudit={activeAuditRuns[0]}
              snapshot={activeSnapshot}
              brandProbes={activeBrandProbes}
              busyRefresh={busyRefresh}
              busyAudit={busyAudit}
              onRefreshAll={() => void handleRefreshAll()}
              onRunAudit={() => void handleRunAudit()}
              onNavigateTab={(next) => setTab(next)}
              onStartGuidedSetup={handleStartGuidedSetup}
              onInvestigateAlert={handleInvestigateAlert}
              onDismissAlert={(alertId) => void store.dismissAlert(alertId, activeSite.id)}
            />
          ) : tab === "audit" && activeSite ? (
            <AuditWorkspace
              site={activeSite}
              runs={activeAuditRuns}
              repoReport={state.repoReports[activeSite.id]}
              busyAudit={busyAudit}
              busyRepo={busyRepo}
              onRunAudit={() => void handleRunAudit()}
              onCheckRepo={() => void handleCheckRepo()}
              onFixFinding={handleFixFinding}
            />
          ) : tab === "searchPush" && activeSite ? (
            <SearchPushWorkspace
              site={activeSite}
              snapshot={activeSnapshot}
              pushLedger={state.pushLedger}
              busyPush={busyPush}
              busyInspect={busyInspect}
              inspectOutput={inspectOutput}
              onInspectUrl={(url) => void handleInspectUrl(url)}
              onPushUrls={(urls, channels) => void handlePushUrls(urls, channels)}
              onSaveBaiduSnapshot={(snap: BaiduConsoleSnapshot) => {
                void store.saveBaiduConsoleSnapshot(activeSite.id, snap);
                ctx.ui.notify({ message: "Saved ✓", variant: "success" });
              }}
              onOpenExternal={handleOpenExternal}
            />
          ) : tab === "crawlerRadar" && activeSite ? (
            <CrawlerRadarWorkspace
              site={activeSite}
              slice={activeSnapshot?.cloudflare}
              busy={busyRadar}
              onRefresh={(hours) => void handleRefreshRadar(hours)}
              onOpenConnections={() => setTab("connections")}
              onStartGuidedSetup={() => handleStartGuidedSetup("cloudflare")}
              onOpenExternal={handleOpenExternal}
            />
          ) : tab === "geoLab" && activeBrand ? (
            <GeoVisibilityLab
              brand={activeBrand}
              probes={activeBrandProbes}
              busyProbe={busyProbe}
              onAddPrompt={(cluster, text) =>
                void store.addBrandPrompt(activeBrand.id, {
                  cluster,
                  text,
                  locale: activeBrand.defaultLocale,
                  intent: "commercial",
                })
              }
              onRemovePrompt={(promptId) => void store.removeBrandPrompt(activeBrand.id, promptId)}
              onRunProbe={(prompts, modelKey) => void handleRunGeoProbe(prompts, modelKey)}
              onAskAiGenerate={() => handleStartGuidedSetup("geo")}
              onUpdateCompetitors={(rawLines) => {
                const parsed = rawLines
                  .split(/\r?\n/)
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .map((line, idx) => {
                    const [name, dom] = line.split("|");
                    return {
                      id: `comp-${Date.now()}-${idx}`,
                      name: (name ?? "").trim(),
                      aliases: [],
                      domains: dom ? [dom.trim()] : [],
                    };
                  })
                  .filter((c) => c.name);
                void store.updateBrandCompetitors(activeBrand.id, parsed);
                ctx.ui.notify({ message: "Saved ✓", variant: "success" });
              }}
            />
          ) : tab === "connections" && activeSite ? (
            <ConnectionsWorkspace
              site={activeSite}
              knownProjects={knownProjects}
              grants={grants}
              cliStatuses={state.cliStatuses}
              cliProviderStatuses={cliProviderStatuses}
              oauthStatus={oauthStatus}
              busyCli={busyCli}
              busySave={busySave}
              busyOauth={busyOauth}
              onSave={handleSaveConnections}
              onStartGuidedSetup={handleStartGuidedSetup}
              onDiscoverCfZone={async (token) => {
                try {
                  const zones = await discoverCloudflareZones(ctx, token, activeSite.domain);
                  const found = zones[0] ?? null;
                  if (!found) {
                    ctx.ui.notify({ message: `No Cloudflare zone found for ${activeSite.domain}`, variant: "warning" });
                  } else {
                    ctx.ui.notify({ message: `Zone: ${found.name} (${found.id})`, variant: "success" });
                  }
                  return found;
                } catch (error) {
                  ctx.ui.notify({ message: t("errors.refreshFailed"), error });
                  return null;
                }
              }}
              onPickDirectory={handlePickDirectory}
              onScanCli={() => void handleScanCli()}
              onInstallCli={(providerId) => void handleInstallCli(providerId)}
              onConnectOAuth={(clientId, clientSecret) => void handleConnectOAuth(clientId, clientSecret)}
              onDisconnectOAuth={() => void handleDisconnectOAuth()}
              onOpenExternal={handleOpenExternal}
            />
          ) : tab === "discoverability" ? (
            <DiscoverabilityWorkspace ctx={ctx} store={store} activeSite={activeSite} knownProjects={knownProjects} />
          ) : (
            <EmptyStatePanel
              iconClass="icon-[solar--stars-minimalistic-linear]"
              title={t("wizard.emptyTitle")}
              description={t("wizard.emptyDesc")}
              action={
                <Button type="button" variant="primary" size="sm" onClick={() => handleStartGuidedSetup("all")}>
                  {t("wizard.startAll")}
                </Button>
              }
            />
          )}
        </div>
      </div>

      {dialog ? (
        <AddSiteDialog
          dialog={dialog}
          brands={state.brands}
          knownProjects={knownProjects}
          defaultBrandId={activeBrand?.id}
          onCancel={() => setDialog(null)}
          onAskAiForProject={() => handleStartGuidedSetup("repo")}
          onPickDirectory={handlePickDirectory}
          onSubmitAddSite={async (payload) => {
            const added = await store.addSite(payload);
            ctx.ui.notify({ message: `${added.site.domain} ✓`, variant: "success" });
          }}
          onSubmitEditSite={async (siteId, payload) => {
            const updated = await store.updateSite(siteId, payload);
            if (updated) {
              ctx.ui.notify({ message: `${updated.domain} ✓`, variant: "success" });
            }
          }}
          onSubmitAddBrand={async (payload) => {
            const brand = await store.createBrand(payload);
            ctx.ui.notify({ message: `${brand.name} ✓`, variant: "success" });
          }}
          onSubmitEditBrand={async (brandId, payload) => {
            const updated = await store.updateBrand(brandId, {
              name: payload.name,
              aliases: payload.aliases,
              sameAs: payload.sameAs,
              competitors: payload.competitors.map((c, idx) => ({
                id: `comp-${Date.now()}-${idx}`,
                name: c.name,
                aliases: [],
                domains: c.domains,
              })),
            });
            if (updated) {
              ctx.ui.notify({ message: `${updated.name} ✓`, variant: "success" });
            }
          }}
        />
      ) : null}
    </div>
  );
}

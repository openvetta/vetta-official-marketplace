import type { PluginContext, PluginFsGrant, PluginProject, PluginSpace } from "@vetta-org/plugin-sdk";
import { createEmptyPersistedState, normalizeUrlInput, PersistedStateSchema } from "./observatory-schemas";
import { evaluateObservatoryHealth } from "./observatory-health";
import type {
  AuditRun,
  BaiduConsoleSnapshot,
  BrandProfile,
  CliToolStatus,
  CompetitorEntity,
  GeoProbeRun,
  GeoPromptItem,
  KnownWorkspaceProject,
  ObservatoryPersistedState,
  PushRecord,
  RepoBindingConfig,
  RepoSeoCheckReport,
  SiteConnections,
  SiteObservatorySnapshot,
  SiteProfile,
} from "./observatory-types";
import type { DiscoverableEntity } from "./discoverability-types";
import type { ScheduleSetting, ScheduleTaskKey } from "./schedule-settings";

export const STATE_FILE = "observatory-state.json";
const MAX_AUDITS_PER_SITE = 25;
const MAX_PUSH_LEDGER = 120;
const MAX_PROBES_PER_BRAND = 200;

export type SecretFieldKey =
  | "google.serviceAccountJson"
  | "google.oauthAccessToken"
  | "google.psiApiKey"
  | "bing.apiKey"
  | "baidu.pushToken"
  | "cloudflare.apiToken";

export function secretStorageKey(siteId: string, field: SecretFieldKey): string {
  return `site:${siteId}:${field}`;
}

function makeRepoBinding(
  prev: RepoBindingConfig | undefined,
  rootPath: string,
  explicitGrantId?: string | null,
): RepoBindingConfig | undefined {
  const cleaned = rootPath.trim();
  if (!cleaned) return undefined;
  const grantId =
    explicitGrantId !== undefined
      ? (explicitGrantId ?? undefined)
      : prev?.rootPath === cleaned
        ? prev.grantId
        : undefined;
  return {
    rootPath: cleaned,
    ...(grantId ? { grantId } : {}),
    ...(prev?.frameworkHint ? { frameworkHint: prev.frameworkHint } : {}),
    ...(prev?.contentPaths ? { contentPaths: prev.contentPaths } : {}),
  };
}

export class ObservatoryStore {
  private state: ObservatoryPersistedState = createEmptyPersistedState();
  private listeners = new Set<() => void>();
  private loaded = false;
  private loadPromise: Promise<void> | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private lastWrittenRevision: string | null = null;
  private hostProjects: PluginProject[] = [];
  private hostSpaces: PluginSpace[] = [];
  private grants: PluginFsGrant[] = [];

  constructor(private readonly ctx: PluginContext) {}

  getState(): ObservatoryPersistedState {
    return this.state;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (!this.loadPromise) {
      this.loadPromise = this.loadFromStorage();
    }
    return this.loadPromise;
  }

  private async loadFromStorage(): Promise<void> {
    try {
      if (this.ctx.permissions.has("storage.read")) {
        const storage = this.ctx.storage;
        let raw: string | null | undefined;
        if (typeof storage.readSnapshot === "function") {
          const snapshot = await storage.readSnapshot([STATE_FILE], "utf8");
          this.lastWrittenRevision = snapshot.revision ?? null;
          raw = snapshot.files[STATE_FILE];
        } else {
          raw = await storage.readFile(STATE_FILE, "utf8");
        }
        if (raw) {
          this.applyRawState(raw);
        }
      }
    } catch (error) {
      this.ctx.ui.notify({
        message: "Failed to load saved SEO & GEO observatory data; starting fresh.",
        variant: "warning",
        error,
      });
    } finally {
      this.loaded = true;
      this.emit();
    }
  }

  private applyRawState(raw: string): boolean {
    try {
      const parsed = PersistedStateSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return false;
      this.state = parsed.data as ObservatoryPersistedState;
      return true;
    } catch {
      return false;
    }
  }

  private schedulePersist(): Promise<void> {
    const snapshotJson = JSON.stringify(this.state, null, 2);
    this.persistChain = this.persistChain.then(async () => {
      if (!this.ctx.permissions.has("storage.write")) return;
      try {
        const storage = this.ctx.storage;
        if (typeof storage.commit === "function") {
          const result = await storage.commit([{ type: "write", path: STATE_FILE, data: snapshotJson, encoding: "utf8" }]);
          this.lastWrittenRevision = result.revision;
        } else {
          const result = await storage.writeFile(STATE_FILE, snapshotJson, "utf8");
          this.lastWrittenRevision = result?.revision ?? null;
        }
      } catch (error) {
        this.ctx.ui.notify({
          message: this.ctx.i18n.t("errors.saveFailed"),
          error,
        });
      }
    });
    return this.persistChain;
  }

  /**
   * Pull state written by another window or plugin instance (`ctx.storage.onDidChange`).
   * Own writes are ignored by comparing committed revisions after the persist queue settles.
   */
  async syncFromStorage(): Promise<void> {
    if (!this.ctx.permissions.has("storage.read")) return;
    await this.persistChain;
    await this.ensureLoaded();
    try {
      const storage = this.ctx.storage;
      if (typeof storage.readSnapshot !== "function") return;
      const snapshot = await storage.readSnapshot([STATE_FILE], "utf8");
      if (snapshot.revision && snapshot.revision === this.lastWrittenRevision) return;
      const raw = snapshot.files[STATE_FILE];
      if (raw && this.applyRawState(raw)) {
        this.lastWrittenRevision = snapshot.revision ?? null;
        this.emit();
      }
    } catch {
      // ignore transient read errors; the next change notification retries
    }
  }

  /** Refresh the cached Vetta sidebar projects (`ctx.projects`) and spaces. */
  async refreshHostProjects(): Promise<void> {
    if (!this.ctx.permissions.has("projects.read")) return;
    try {
      const [projects, spaces] = await Promise.all([
        this.ctx.projects?.list ? this.ctx.projects.list({ includeArchived: false }) : Promise.resolve([]),
        this.ctx.spaces?.list ? this.ctx.spaces.list() : Promise.resolve([]),
      ]);
      this.hostProjects = [...projects];
      this.hostSpaces = [...spaces];
      this.emit();
    } catch {
      // host API unavailable on older builds
    }
  }

  getHostProjects(): readonly PluginProject[] {
    return this.hostProjects;
  }

  getHostSpaces(): readonly PluginSpace[] {
    return this.hostSpaces;
  }

  /** Refresh directory/file grants the user handed to this plugin. */
  async refreshGrants(): Promise<void> {
    if (typeof this.ctx.fs?.listGrants !== "function") return;
    try {
      this.grants = [...(await this.ctx.fs.listGrants())];
      this.emit();
    } catch {
      // ignore when grants are unavailable
    }
  }

  getGrants(): readonly PluginFsGrant[] {
    return this.grants;
  }


  private async update(updater: (prev: ObservatoryPersistedState) => ObservatoryPersistedState): Promise<void> {
    await this.ensureLoaded();
    this.state = updater(this.state);
    this.emit();
    return this.schedulePersist();
  }

  async updateScheduleSetting(key: ScheduleTaskKey, setting: ScheduleSetting): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      scheduleSettings: { ...prev.scheduleSettings, [key]: setting },
    }));
  }

  getActiveSite(): SiteProfile | null {
    const byId = this.state.sites.find((s) => s.id === this.state.activeSiteId);
    return byId ?? this.state.sites[0] ?? null;
  }

  getActiveBrand(): BrandProfile | null {
    const activeSite = this.getActiveSite();
    if (activeSite) {
      const brand = this.state.brands.find((b) => b.id === activeSite.brandId);
      if (brand) return brand;
    }
    return this.state.brands.find((b) => b.id === this.state.activeBrandId) ?? this.state.brands[0] ?? null;
  }

  findSiteByIdOrUrl(siteIdOrUrl?: string): SiteProfile | null {
    if (!siteIdOrUrl) return this.getActiveSite();
    const direct = this.state.sites.find((s) => s.id === siteIdOrUrl || s.domain === siteIdOrUrl.toLowerCase());
    if (direct) return direct;
    try {
      const { primaryUrl, domain } = normalizeUrlInput(siteIdOrUrl);
      return (
        this.state.sites.find((s) => s.primaryUrl === primaryUrl || s.domain === domain) ?? null
      );
    } catch {
      return null;
    }
  }

  findSiteForCwd(cwd: string | null): SiteProfile | null {
    if (!cwd) return null;
    const normalized = cwd.replace(/\/+$/, "");
    return (
      this.state.sites.find((s) => {
        const root = s.repoBinding?.rootPath?.replace(/\/+$/, "");
        return root && (normalized === root || normalized.startsWith(`${root}/`));
      }) ?? null
    );
  }

  async selectSite(siteId: string): Promise<void> {
    await this.ensureLoaded();
    const site = this.state.sites.find((s) => s.id === siteId);
    if (!site) return;
    await this.update((prev) => ({
      ...prev,
      activeSiteId: site.id,
      activeBrandId: site.brandId,
    }));
  }

  async selectBrand(brandId: string): Promise<void> {
    await this.ensureLoaded();
    const brand = this.state.brands.find((b) => b.id === brandId);
    if (!brand) return;
    const firstSite = this.state.sites.find((s) => s.brandId === brandId);
    await this.update((prev) => ({
      ...prev,
      activeBrandId: brandId,
      activeSiteId: firstSite?.id ?? prev.activeSiteId,
    }));
  }

  async createBrand(input: {
    name: string;
    aliases?: string[];
    sameAs?: string[];
    description?: string;
    defaultLocale?: string;
    competitors?: Array<{ name: string; domains?: string[]; aliases?: string[] }>;
  }): Promise<BrandProfile> {
    const now = new Date().toISOString();
    const competitors: CompetitorEntity[] = (input.competitors ?? []).map((c, idx) => ({
      id: `comp-${Date.now()}-${idx}`,
      name: c.name.trim(),
      domains: c.domains ?? [],
      aliases: c.aliases ?? [],
    }));
    const brand: BrandProfile = {
      id: `brand-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      aliases: (input.aliases ?? []).map((a) => a.trim()).filter(Boolean),
      sameAs: (input.sameAs ?? []).map((s) => s.trim()).filter(Boolean),
      description: input.description?.trim(),
      defaultLocale: input.defaultLocale?.trim() || "en",
      competitors,
      prompts: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.update((prev) => ({
      ...prev,
      brands: [...prev.brands, brand],
      activeBrandId: brand.id,
    }));
    return brand;
  }

  async addSite(input: {
    url: string;
    name?: string;
    brandId?: string | null;
    repoPath?: string;
    repoGrantId?: string;
    locales?: string[];
  }): Promise<{ brand: BrandProfile; site: SiteProfile }> {
    await this.ensureLoaded();
    const { primaryUrl, domain } = normalizeUrlInput(input.url);
    const now = new Date().toISOString();

    let brand = input.brandId ? this.state.brands.find((b) => b.id === input.brandId) : undefined;
    if (!brand) {
      const guessedBrandName = domain
        .split(".")[0]
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
      brand = await this.createBrand({
        name: guessedBrandName || domain,
        aliases: [domain],
        defaultLocale: input.locales?.[0] || "en",
      });
    }

    const locales = (input.locales ?? []).map((l) => l.trim()).filter(Boolean);
    const site: SiteProfile = {
      id: `site-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      brandId: brand.id,
      name: input.name?.trim() || domain,
      primaryUrl,
      domain,
      locales: locales.length > 0 ? locales : [brand.defaultLocale || "en"],
      defaultLocale: locales[0] || brand.defaultLocale || "en",
      connections: {},
      repoBinding: input.repoPath?.trim()
        ? { rootPath: input.repoPath.trim(), ...(input.repoGrantId ? { grantId: input.repoGrantId } : {}) }
        : undefined,
      trackedUrls: [primaryUrl],
      createdAt: now,
      updatedAt: now,
    };

    await this.update((prev) => ({
      ...prev,
      sites: [...prev.sites, site],
      activeBrandId: brand!.id,
      activeSiteId: site.id,
    }));

    return { brand, site };
  }

  async updateBrand(
    brandId: string,
    patch: {
      name?: string;
      aliases?: string[];
      sameAs?: string[];
      description?: string;
      defaultLocale?: string;
      competitors?: CompetitorEntity[];
    },
  ): Promise<BrandProfile | null> {
    let updated: BrandProfile | null = null;
    await this.update((prev) => ({
      ...prev,
      brands: prev.brands.map((b) => {
        if (b.id !== brandId) return b;
        updated = {
          ...b,
          name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : b.name,
          aliases: patch.aliases !== undefined ? patch.aliases.map((a) => a.trim()).filter(Boolean) : b.aliases,
          sameAs: patch.sameAs !== undefined ? patch.sameAs.map((s) => s.trim()).filter(Boolean) : b.sameAs,
          description: patch.description !== undefined ? patch.description.trim() || undefined : b.description,
          defaultLocale:
            patch.defaultLocale !== undefined && patch.defaultLocale.trim() ? patch.defaultLocale.trim() : b.defaultLocale,
          competitors: patch.competitors !== undefined ? patch.competitors : b.competitors,
          updatedAt: new Date().toISOString(),
        };
        return updated;
      }),
    }));
    return updated;
  }

  async updateSite(
    siteId: string,
    patch: {
      name?: string;
      url?: string;
      brandId?: string;
      locales?: string[];
      repoPath?: string | null;
      repoGrantId?: string | null;
    },
  ): Promise<SiteProfile | null> {
    let normalizedUrl: { primaryUrl: string; domain: string } | null = null;
    if (patch.url !== undefined && patch.url.trim()) {
      normalizedUrl = normalizeUrlInput(patch.url);
    }

    let updated: SiteProfile | null = null;
    await this.update((prev) => ({
      ...prev,
      activeBrandId:
        prev.activeSiteId === siteId && patch.brandId && prev.brands.some((b) => b.id === patch.brandId)
          ? patch.brandId
          : prev.activeBrandId,
      sites: prev.sites.map((s) => {
        if (s.id !== siteId) return s;
        const nextLocales =
          patch.locales !== undefined ? patch.locales.map((l) => l.trim()).filter(Boolean) : s.locales;
        const nextRepo =
          patch.repoPath === undefined
            ? s.repoBinding
            : patch.repoPath && patch.repoPath.trim()
              ? makeRepoBinding(s.repoBinding, patch.repoPath, patch.repoGrantId)
              : undefined;
        const nextBrandId =
          patch.brandId && prev.brands.some((b) => b.id === patch.brandId) ? patch.brandId : s.brandId;
        updated = {
          ...s,
          brandId: nextBrandId,
          name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : s.name,
          primaryUrl: normalizedUrl ? normalizedUrl.primaryUrl : s.primaryUrl,
          domain: normalizedUrl ? normalizedUrl.domain : s.domain,
          locales: nextLocales.length > 0 ? nextLocales : s.locales,
          defaultLocale: nextLocales[0] ?? s.defaultLocale,
          repoBinding: nextRepo,
          trackedUrls: normalizedUrl
            ? Array.from(new Set([normalizedUrl.primaryUrl, ...s.trackedUrls.filter((u) => u !== s.primaryUrl)]))
            : s.trackedUrls,
          updatedAt: new Date().toISOString(),
        };
        return updated;
      }),
    }));
    if (patch.repoPath && patch.repoPath.trim()) {
      await this.recordKnownProject(patch.repoPath.trim());
    }
    return updated;
  }

  async recordKnownProject(rawPath: string, displayName?: string): Promise<void> {
    await this.ensureLoaded();
    const cleaned = rawPath.trim().replace(/\/+$/, "");
    if (!cleaned) return;
    let resolvedName = displayName?.trim() || undefined;
    let spaceId: string | undefined;
    let location: "local" | "ssh" | undefined;
    let fromHost = false;
    const hostProject = this.hostProjects.find((p) => p.cwd.replace(/\/+$/, "") === cleaned);
    if (hostProject) {
      resolvedName = resolvedName || hostProject.name;
      spaceId = hostProject.spaceId;
      location = hostProject.location;
      fromHost = true;
    } else if (this.ctx.permissions.has("projects.read") && typeof this.ctx.projects?.resolve === "function") {
      try {
        const resolved = await this.ctx.projects.resolve(cleaned);
        if (resolved) {
          resolvedName = resolvedName || resolved.name;
          spaceId = resolved.spaceId;
          location = resolved.location;
          fromHost = true;
        }
      } catch {
        // project resolution is best-effort
      }
    }
    const segments = cleaned.replace(/\\/g, "/").split("/").filter(Boolean);
    const baseName = resolvedName || segments[segments.length - 1] || cleaned;
    const existing = this.state.knownProjects ?? [];
    const current = existing.find((p) => p.path === cleaned);
    if (
      current &&
      current.name === baseName &&
      current.spaceId === spaceId &&
      Date.now() - Date.parse(current.lastSeenAt) < 60_000
    ) {
      return;
    }
    const nextItem: KnownWorkspaceProject = {
      path: cleaned,
      name: baseName,
      lastSeenAt: new Date().toISOString(),
      ...(spaceId ? { spaceId } : {}),
      ...(location ? { location } : {}),
      source: fromHost ? "vetta-project" : "derived",
    };
    await this.update((prev) => ({
      ...prev,
      knownProjects: [nextItem, ...(prev.knownProjects ?? []).filter((p) => p.path !== cleaned)].slice(0, 24),
    }));
  }

  getKnownProjects(): KnownWorkspaceProject[] {
    const byPath = new Map<string, KnownWorkspaceProject>();
    const add = (
      p: string,
      name?: string,
      lastSeenAt?: string,
      extras?: { spaceId?: string; location?: "local" | "ssh"; source?: "vetta-project" | "derived" },
    ) => {
      const cleaned = p.trim().replace(/\/+$/, "");
      if (!cleaned) return;
      const segments = cleaned.replace(/\\/g, "/").split("/").filter(Boolean);
      const label = name?.trim() || segments[segments.length - 1] || cleaned;
      if (!byPath.has(cleaned)) {
        byPath.set(cleaned, {
          path: cleaned,
          name: label,
          lastSeenAt: lastSeenAt ?? new Date().toISOString(),
          ...(extras?.spaceId ? { spaceId: extras.spaceId } : {}),
          ...(extras?.location ? { location: extras.location } : {}),
          ...(extras?.source ? { source: extras.source } : {}),
        });
      }
    };

    // Vetta sidebar projects first — authoritative `ctx.projects.list()`
    for (const project of this.hostProjects) {
      add(project.cwd, project.name, undefined, {
        spaceId: project.spaceId,
        location: project.location,
        source: "vetta-project",
      });
    }

    try {
      if (this.ctx.permissions.has("workspace.read") && this.ctx.fileExplorer?.getWorkspaceRoots) {
        for (const root of this.ctx.fileExplorer.getWorkspaceRoots()) {
          add(root.path, root.name, undefined, { source: "vetta-project" });
        }
      }
    } catch {
      // ignore if file explorer is unavailable
    }

    for (const item of this.state.knownProjects ?? []) {
      add(item.path, item.name, item.lastSeenAt, {
        spaceId: item.spaceId,
        location: item.location,
        source: item.source ?? "derived",
      });
    }

    for (const site of this.state.sites) {
      if (site.repoBinding?.rootPath) {
        add(site.repoBinding.rootPath, undefined, undefined, { source: "derived" });
      }
    }

    return [...byPath.values()];
  }

  async upsertEntity(entity: DiscoverableEntity): Promise<DiscoverableEntity> {
    const saved: DiscoverableEntity = {
      ...entity,
      id: entity.id || `entity-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: new Date().toISOString(),
    };
    await this.update((prev) => {
      const exists = prev.entities.some((e) => e.id === saved.id);
      return {
        ...prev,
        entities: exists ? prev.entities.map((e) => (e.id === saved.id ? saved : e)) : [...prev.entities, saved],
      };
    });
    return saved;
  }

  async deleteEntity(entityId: string): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      entities: prev.entities.filter((e) => e.id !== entityId),
    }));
  }

  async deleteSite(siteId: string): Promise<void> {
    await this.update((prev) => {
      const remaining = prev.sites.filter((s) => s.id !== siteId);
      const nextActiveSite = prev.activeSiteId === siteId ? (remaining[0]?.id ?? null) : prev.activeSiteId;
      const { [siteId]: _a, ...restAudits } = prev.auditRuns;
      const { [siteId]: _s, ...restSnapshots } = prev.snapshots;
      const { [siteId]: _r, ...restReports } = prev.repoReports;
      return {
        ...prev,
        sites: remaining,
        activeSiteId: nextActiveSite,
        auditRuns: restAudits,
        snapshots: restSnapshots,
        repoReports: restReports,
      };
    });
  }

  async deleteBrand(brandId: string): Promise<void> {
    await this.update((prev) => {
      const removedSiteIds = new Set(prev.sites.filter((s) => s.brandId === brandId).map((s) => s.id));
      const remainingBrands = prev.brands.filter((b) => b.id !== brandId);
      const remainingSites = prev.sites.filter((s) => s.brandId !== brandId);
      const auditRuns = { ...prev.auditRuns };
      const snapshots = { ...prev.snapshots };
      for (const sid of removedSiteIds) {
        delete auditRuns[sid];
        delete snapshots[sid];
      }
      const { [brandId]: _p, ...restProbes } = prev.geoProbes;
      return {
        ...prev,
        brands: remainingBrands,
        sites: remainingSites,
        activeBrandId: prev.activeBrandId === brandId ? (remainingBrands[0]?.id ?? null) : prev.activeBrandId,
        activeSiteId: prev.activeSiteId && removedSiteIds.has(prev.activeSiteId) ? (remainingSites[0]?.id ?? null) : prev.activeSiteId,
        auditRuns,
        snapshots,
        geoProbes: restProbes,
      };
    });
  }

  async updateSiteConnections(
    siteId: string,
    connections: SiteConnections,
    repoRootPath?: string,
    repoGrantId?: string | null,
  ): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      sites: prev.sites.map((s) =>
        s.id === siteId
          ? {
              ...s,
              connections,
              repoBinding:
                repoRootPath !== undefined
                  ? makeRepoBinding(s.repoBinding, repoRootPath, repoGrantId)
                  : s.repoBinding,
              updatedAt: new Date().toISOString(),
            }
          : s,
      ),
    }));
  }

  async bindRepoPath(siteId: string, rootPath: string, grantId?: string | null): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      sites: prev.sites.map((s) =>
        s.id === siteId
          ? { ...s, repoBinding: makeRepoBinding(s.repoBinding, rootPath, grantId), updatedAt: new Date().toISOString() }
          : s,
      ),
    }));
  }

  async clearProviderConnection(siteId: string, provider: "google" | "bing" | "baidu" | "cloudflare"): Promise<void> {
    const secretMap: Record<"google" | "bing" | "baidu" | "cloudflare", SecretFieldKey[]> = {
      google: ["google.serviceAccountJson", "google.oauthAccessToken", "google.psiApiKey"],
      bing: ["bing.apiKey"],
      baidu: ["baidu.pushToken"],
      cloudflare: ["cloudflare.apiToken"],
    };
    if (this.ctx.permissions.has("secrets.write")) {
      for (const field of secretMap[provider]) {
        await this.ctx.secrets.delete(secretStorageKey(siteId, field));
      }
    }
    await this.update((prev) => ({
      ...prev,
      sites: prev.sites.map((s) => {
        if (s.id !== siteId) return s;
        const nextConnections = { ...s.connections };
        delete nextConnections[provider];
        return { ...s, connections: nextConnections, updatedAt: new Date().toISOString() };
      }),
    }));
  }

  async setSecret(siteId: string, field: SecretFieldKey, value: string): Promise<void> {
    if (!this.ctx.permissions.has("secrets.write")) {
      throw new Error("Missing secrets.write permission");
    }
    const key = secretStorageKey(siteId, field);
    if (!value.trim()) {
      await this.ctx.secrets.delete(key);
    } else {
      await this.ctx.secrets.set(key, value.trim());
    }
  }

  async getSecret(siteId: string, field: SecretFieldKey): Promise<string | undefined> {
    if (!this.ctx.permissions.has("secrets.read")) return undefined;
    return this.ctx.secrets.get(secretStorageKey(siteId, field));
  }

  async hasSecret(siteId: string, field: SecretFieldKey): Promise<boolean> {
    if (!this.ctx.permissions.has("secrets.read")) return false;
    return this.ctx.secrets.has(secretStorageKey(siteId, field));
  }

  async recordAuditRun(run: AuditRun): Promise<void> {
    await this.update((prev) => {
      const existing = prev.auditRuns[run.siteId] ?? [];
      const nextRuns = [run, ...existing].slice(0, MAX_AUDITS_PER_SITE);
      const currentSnapshot = prev.snapshots[run.siteId];
      const health = evaluateObservatoryHealth({
        siteId: run.siteId,
        latestAudit: run,
        snapshot: currentSnapshot,
        recentPushes: prev.pushLedger,
        dismissedAlertIds: prev.dismissedAlertIds,
      });
      const updatedSnapshot: SiteObservatorySnapshot = {
        siteId: run.siteId,
        updatedAt: run.finishedAt,
        healthScore: health.healthScore,
        google: currentSnapshot?.google,
        bing: currentSnapshot?.bing,
        baidu: currentSnapshot?.baidu,
        cloudflare: currentSnapshot?.cloudflare,
        performance: currentSnapshot?.performance,
        alerts: health.alerts,
        quotas: health.quotas,
        sources: currentSnapshot?.sources ?? [],
      };
      return {
        ...prev,
        auditRuns: { ...prev.auditRuns, [run.siteId]: nextRuns },
        snapshots: { ...prev.snapshots, [run.siteId]: updatedSnapshot },
      };
    });
  }

  async saveObservatorySnapshot(siteId: string, patch: Partial<SiteObservatorySnapshot>): Promise<SiteObservatorySnapshot> {
    let saved!: SiteObservatorySnapshot;
    await this.update((prev) => {
      const current = prev.snapshots[siteId];
      const merged: Partial<SiteObservatorySnapshot> = {
        ...current,
        ...patch,
        sources: patch.sources ?? current?.sources ?? [],
      };
      const latestAudit = prev.auditRuns[siteId]?.[0];
      const health = evaluateObservatoryHealth({
        siteId,
        latestAudit,
        snapshot: merged,
        recentPushes: prev.pushLedger,
        dismissedAlertIds: prev.dismissedAlertIds,
      });
      saved = {
        siteId,
        updatedAt: new Date().toISOString(),
        healthScore: health.healthScore,
        google: merged.google,
        bing: merged.bing,
        baidu: merged.baidu,
        cloudflare: merged.cloudflare,
        performance: merged.performance,
        alerts: health.alerts,
        quotas: health.quotas,
        sources: merged.sources ?? [],
      };
      return {
        ...prev,
        snapshots: { ...prev.snapshots, [siteId]: saved },
      };
    });
    return saved;
  }

  async saveBaiduConsoleSnapshot(siteId: string, consoleSnapshot: BaiduConsoleSnapshot): Promise<void> {
    await this.ensureLoaded();
    const existing = this.state.snapshots[siteId]?.baidu;
    await this.saveObservatorySnapshot(siteId, {
      baidu: {
        fetchedAt: consoleSnapshot.capturedAt,
        pushConfigured: existing?.pushConfigured ?? Boolean(this.state.sites.find((s) => s.id === siteId)?.connections.baidu?.hasPushToken),
        lastRemain: existing?.lastRemain,
        lastSuccess: existing?.lastSuccess,
        fastCrawlEligible: existing?.fastCrawlEligible,
        consoleSnapshot,
      },
    });
  }

  async appendPushRecords(records: PushRecord[]): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      pushLedger: [...records, ...prev.pushLedger].slice(0, MAX_PUSH_LEDGER),
    }));
  }

  async addBrandPrompt(brandId: string, input: Omit<GeoPromptItem, "id" | "createdAt">): Promise<GeoPromptItem> {
    const item: GeoPromptItem = {
      ...input,
      id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    await this.update((prev) => ({
      ...prev,
      brands: prev.brands.map((b) =>
        b.id === brandId ? { ...b, prompts: [item, ...b.prompts], updatedAt: new Date().toISOString() } : b,
      ),
    }));
    return item;
  }

  async removeBrandPrompt(brandId: string, promptId: string): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      brands: prev.brands.map((b) =>
        b.id === brandId
          ? { ...b, prompts: b.prompts.filter((p) => p.id !== promptId), updatedAt: new Date().toISOString() }
          : b,
      ),
    }));
  }

  async updateBrandCompetitors(brandId: string, competitors: CompetitorEntity[]): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      brands: prev.brands.map((b) =>
        b.id === brandId ? { ...b, competitors, updatedAt: new Date().toISOString() } : b,
      ),
    }));
  }

  async appendGeoProbes(brandId: string, runs: GeoProbeRun[]): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      geoProbes: {
        ...prev.geoProbes,
        [brandId]: [...runs, ...(prev.geoProbes[brandId] ?? [])].slice(0, MAX_PROBES_PER_BRAND),
      },
    }));
  }

  async saveCliStatuses(statuses: CliToolStatus[]): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      cliStatuses: statuses,
    }));
  }

  async saveRepoReport(siteId: string, report: RepoSeoCheckReport): Promise<void> {
    await this.update((prev) => ({
      ...prev,
      repoReports: { ...prev.repoReports, [siteId]: report },
    }));
  }

  async dismissAlert(alertId: string, siteId: string): Promise<void> {
    await this.update((prev) => {
      const dismissedAlertIds = Array.from(new Set([...prev.dismissedAlertIds, alertId]));
      const snap = prev.snapshots[siteId];
      if (!snap) return { ...prev, dismissedAlertIds };
      return {
        ...prev,
        dismissedAlertIds,
        snapshots: {
          ...prev.snapshots,
          [siteId]: {
            ...snap,
            alerts: snap.alerts.filter((a) => a.id !== alertId),
          },
        },
      };
    });
  }
}

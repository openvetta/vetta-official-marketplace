import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect } from "@vetta-org/theme-ui/plugin-ui";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  INPUT_FILL_CLASS,
  Input,
  TEXTAREA_FILL_CLASS,
  cn,
} from "@vetta-org/ui";
import type { BrandProfile, KnownWorkspaceProject, SiteProfile } from "../../../domain/observatory-types";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

export type EditorDialogState =
  | { mode: "add-site" }
  | { mode: "edit-site"; site: SiteProfile }
  | { mode: "add-brand" }
  | { mode: "edit-brand"; brand: BrandProfile };

export interface AddSiteDialogProps {
  dialog: EditorDialogState;
  brands: BrandProfile[];
  knownProjects: KnownWorkspaceProject[];
  defaultBrandId?: string | null;
  onCancel: () => void;
  onAskAiForProject: () => void;
  onPickDirectory: () => Promise<{ path: string; grantId: string } | null>;
  onSubmitAddSite: (payload: {
    url: string;
    name?: string;
    brandId?: string | null;
    repoPath?: string;
    repoGrantId?: string;
    locales?: string[];
  }) => Promise<void>;
  onSubmitEditSite: (
    siteId: string,
    payload: {
      url: string;
      name?: string;
      brandId?: string;
      repoPath: string | null;
      repoGrantId?: string | null;
      locales?: string[];
    },
  ) => Promise<void>;
  onSubmitAddBrand: (payload: {
    name: string;
    aliases: string[];
    sameAs: string[];
    competitors: Array<{ name: string; domains: string[] }>;
  }) => Promise<void>;
  onSubmitEditBrand: (
    brandId: string,
    payload: {
      name: string;
      aliases: string[];
      sameAs: string[];
      competitors: Array<{ name: string; domains: string[] }>;
    },
  ) => Promise<void>;
}

const AUTO_BRAND_VALUE = "__auto__";
const NO_PROJECT_VALUE = "__none__";
const CUSTOM_PROJECT_VALUE = "__custom__";

export function AddSiteDialog({
  dialog,
  brands,
  knownProjects,
  defaultBrandId,
  onCancel,
  onAskAiForProject,
  onPickDirectory,
  onSubmitAddSite,
  onSubmitEditSite,
  onSubmitAddBrand,
  onSubmitEditBrand,
}: AddSiteDialogProps) {
  const { t } = useTranslation();
  const isSiteMode = dialog.mode === "add-site" || dialog.mode === "edit-site";
  const editingSite = dialog.mode === "edit-site" ? dialog.site : null;
  const editingBrand = dialog.mode === "edit-brand" ? dialog.brand : null;

  const [url, setUrl] = useState(editingSite?.primaryUrl ?? "");
  const [siteName, setSiteName] = useState(editingSite?.name ?? "");
  const [brandId, setBrandId] = useState<string>(editingSite?.brandId ?? defaultBrandId ?? AUTO_BRAND_VALUE);
  const initialRepo = editingSite?.repoBinding?.rootPath ?? "";
  const initialIsCustom = Boolean(initialRepo && !knownProjects.some((p) => p.path === initialRepo));
  const [projectChoice, setProjectChoice] = useState<string>(
    !initialRepo ? NO_PROJECT_VALUE : initialIsCustom ? CUSTOM_PROJECT_VALUE : initialRepo,
  );
  const [customRepoPath, setCustomRepoPath] = useState<string>(initialRepo);
  const [repoGrantId, setRepoGrantId] = useState<string | null>(editingSite?.repoBinding?.grantId ?? null);
  const [picking, setPicking] = useState(false);
  const [locales, setLocales] = useState((editingSite?.locales ?? ["zh", "en"]).join(", "));

  const [brandName, setBrandName] = useState(editingBrand?.name ?? "");
  const [brandAliases, setBrandAliases] = useState((editingBrand?.aliases ?? []).join(", "));
  const [brandSameAs, setBrandSameAs] = useState((editingBrand?.sameAs ?? []).join("\n"));
  const [competitorsText, setCompetitorsText] = useState(
    (editingBrand?.competitors ?? []).map((c) => `${c.name}|${c.domains[0] ?? ""}`).join("\n"),
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const resolvedRepoPath =
    projectChoice === NO_PROJECT_VALUE
      ? ""
      : projectChoice === CUSTOM_PROJECT_VALUE
        ? customRepoPath.trim()
        : projectChoice;

  const parseCompetitors = () =>
    competitorsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, dom] = line.split("|");
        return {
          name: (name ?? "").trim(),
          domains: dom ? [dom.trim()] : [],
        };
      })
      .filter((c) => c.name);

  const handleConfirm = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const effectiveBrandId = brandId === AUTO_BRAND_VALUE ? null : brandId;
      if (dialog.mode === "add-site") {
        await onSubmitAddSite({
          url,
          name: siteName.trim() || undefined,
          brandId: effectiveBrandId,
          repoPath: resolvedRepoPath || undefined,
          repoGrantId: repoGrantId ?? undefined,
          locales: locales.split(",").map((l) => l.trim()).filter(Boolean),
        });
      } else if (dialog.mode === "edit-site") {
        await onSubmitEditSite(dialog.site.id, {
          url,
          name: siteName.trim() || undefined,
          brandId: effectiveBrandId ?? undefined,
          repoPath: resolvedRepoPath || null,
          repoGrantId: resolvedRepoPath ? repoGrantId : null,
          locales: locales.split(",").map((l) => l.trim()).filter(Boolean),
        });
      } else if (dialog.mode === "add-brand") {
        if (!brandName.trim()) throw new Error("Brand name is required");
        await onSubmitAddBrand({
          name: brandName.trim(),
          aliases: brandAliases.split(",").map((a) => a.trim()).filter(Boolean),
          sameAs: brandSameAs.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          competitors: parseCompetitors(),
        });
      } else if (dialog.mode === "edit-brand") {
        if (!brandName.trim()) throw new Error("Brand name is required");
        await onSubmitEditBrand(dialog.brand.id, {
          name: brandName.trim(),
          aliases: brandAliases.split(",").map((a) => a.trim()).filter(Boolean),
          sameAs: brandSameAs.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          competitors: parseCompetitors(),
        });
      }
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const titleKey =
    dialog.mode === "add-site"
      ? "dialog.addSiteTitle"
      : dialog.mode === "edit-site"
        ? "dialog.editSiteTitle"
        : dialog.mode === "add-brand"
          ? "dialog.addBrandTitle"
          : "dialog.editBrandTitle";

  const brandOptions = [
    ...(dialog.mode === "add-site" ? [{ value: AUTO_BRAND_VALUE, label: t("dialog.newBrandAuto") }] : []),
    ...brands.map((b) => ({ value: b.id, label: b.name })),
  ];

  const projectOptions = [
    { value: NO_PROJECT_VALUE, label: t("dialog.projectNone") },
    ...knownProjects.map((p) => ({ value: p.path, label: p.name })),
    { value: CUSTOM_PROJECT_VALUE, label: t("dialog.projectManualToggle") },
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-lg" {...PLUGIN_SCOPE_PROPS}>
        <div {...PLUGIN_SCOPE_PROPS} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t(titleKey)}</DialogTitle>
            {dialog.mode === "add-site" ? <DialogDescription>{t("dialog.addSiteDesc")}</DialogDescription> : null}
          </DialogHeader>

          {isSiteMode ? (
            <div className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-[12px] font-medium text-foreground">{t("dialog.siteUrlLabel")}</span>
                <Input
                  autoFocus
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={t("dialog.siteUrlPlaceholder")}
                  className={cn(INPUT_FILL_CLASS, "font-mono text-[12px]")}
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-[12px] text-muted-foreground">{t("dialog.siteNameLabel")}</span>
                  <Input
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    placeholder={t("dialog.siteNamePlaceholder")}
                    className={INPUT_FILL_CLASS}
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="block text-[12px] text-muted-foreground">{t("dialog.brandSelectLabel")}</span>
                  <MotionSelect
                    aria-label={t("dialog.brandSelectLabel")}
                    value={brandId}
                    onValueChange={setBrandId}
                    triggerClassName="w-full"
                    options={brandOptions}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] text-muted-foreground">{t("dialog.projectPickerLabel")}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-primary"
                    onClick={() => {
                      onCancel();
                      onAskAiForProject();
                    }}
                  >
                    {t("dialog.projectAskAi")}
                  </Button>
                </div>

                <MotionSelect
                  aria-label={t("dialog.projectPickerLabel")}
                  value={projectChoice}
                  onValueChange={setProjectChoice}
                  triggerClassName="w-full"
                  options={projectOptions}
                />

                {projectChoice === CUSTOM_PROJECT_VALUE ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={customRepoPath}
                      onChange={(e) => {
                        setCustomRepoPath(e.target.value);
                        setRepoGrantId(null);
                      }}
                      placeholder={t("dialog.repoPathPlaceholder")}
                      className={cn(INPUT_FILL_CLASS, "flex-1 font-mono text-[12px]")}
                    />
                    <Button
                      type="button"
                      variant="field"
                      size="sm"
                      disabled={picking}
                      onClick={async () => {
                        setPicking(true);
                        try {
                          const grant = await onPickDirectory();
                          if (grant) {
                            setCustomRepoPath(grant.path);
                            setRepoGrantId(grant.grantId);
                            setProjectChoice(CUSTOM_PROJECT_VALUE);
                          }
                        } finally {
                          setPicking(false);
                        }
                      }}
                    >
                      {picking ? t("dialog.pickingFolder") : t("dialog.pickFolder")}
                    </Button>
                  </div>
                ) : null}
              </div>

              <label className="block space-y-1.5">
                <span className="text-[12px] text-muted-foreground">{t("dialog.localesLabel")}</span>
                <Input
                  value={locales}
                  onChange={(e) => setLocales(e.target.value)}
                  placeholder={t("dialog.localesPlaceholder")}
                  className={INPUT_FILL_CLASS}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3.5">
              <label className="block space-y-1.5">
                <span className="text-[12px] font-medium text-foreground">{t("dialog.brandNameLabel")}</span>
                <Input
                  autoFocus
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder={t("dialog.brandNamePlaceholder")}
                  className={INPUT_FILL_CLASS}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[12px] text-muted-foreground">{t("dialog.brandAliasesLabel")}</span>
                <Input
                  value={brandAliases}
                  onChange={(e) => setBrandAliases(e.target.value)}
                  placeholder={t("dialog.brandAliasesPlaceholder")}
                  className={INPUT_FILL_CLASS}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[12px] text-muted-foreground">{t("dialog.brandSameAsLabel")}</span>
                <textarea
                  rows={2}
                  value={brandSameAs}
                  onChange={(e) => setBrandSameAs(e.target.value)}
                  placeholder={t("dialog.brandSameAsPlaceholder")}
                  className={cn(TEXTAREA_FILL_CLASS, "w-full rounded-lg px-3 py-2 text-[12px] font-mono")}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[12px] text-muted-foreground">{t("dialog.competitorsLabel")}</span>
                <textarea
                  rows={3}
                  value={competitorsText}
                  onChange={(e) => setCompetitorsText(e.target.value)}
                  placeholder={t("dialog.competitorsPlaceholder")}
                  className={cn(TEXTAREA_FILL_CLASS, "w-full rounded-lg px-3 py-2 text-[12px] font-mono")}
                />
              </label>
            </div>
          )}

          {error ? <p className="text-[12px] text-destructive">{error}</p> : null}

          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={submitting}>
              {t("dialog.cancel")}
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => void handleConfirm()} disabled={submitting}>
              {t("dialog.confirm")}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

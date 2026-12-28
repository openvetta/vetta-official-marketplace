import { useTranslation } from "@vetta-org/plugin-sdk";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@vetta-org/ui";
import type { BrandProfile, SiteObservatorySnapshot, SiteProfile } from "../../../domain/observatory-types";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

export interface SiteSwitcherMenuProps {
  brands: BrandProfile[];
  sites: SiteProfile[];
  snapshots: Record<string, SiteObservatorySnapshot>;
  activeBrand: BrandProfile | null;
  activeSite: SiteProfile | null;
  onSelectSite: (siteId: string) => void;
  onSelectBrand: (brandId: string) => void;
  onAddSite: () => void;
  onAddBrand: () => void;
  onEditSite: (site: SiteProfile) => void;
  onEditBrand: (brand: BrandProfile) => void;
  onDeleteSite: (siteId: string) => void;
  onDeleteBrand: (brandId: string) => void;
}

function dotTone(score?: number): string {
  if (score === undefined) return "bg-muted-foreground/40";
  if (score >= 80) return "bg-emerald-500";
  if (score >= 60) return "bg-amber-500";
  return "bg-destructive";
}

export function SiteSwitcherMenu({
  brands,
  sites,
  snapshots,
  activeBrand,
  activeSite,
  onSelectSite,
  onSelectBrand,
  onAddSite,
  onAddBrand,
  onEditSite,
  onEditBrand,
  onDeleteSite,
  onDeleteBrand,
}: SiteSwitcherMenuProps) {
  const { t } = useTranslation();
  const activeSnap = activeSite ? snapshots[activeSite.id] : undefined;

  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-2 rounded-full px-3 text-[13px] font-medium text-foreground hover:bg-accent/60"
          >
            <span className={cn("size-2 rounded-full shrink-0", dotTone(activeSnap?.healthScore))} aria-hidden />
            <span className="max-w-[180px] truncate">
              {activeSite ? activeSite.name : activeBrand ? activeBrand.name : t("switcher.selectSite")}
            </span>
            {activeSite ? (
              <span className="text-[11px] font-normal text-muted-foreground hidden sm:inline truncate max-w-[140px]">
                {activeSite.domain}
              </span>
            ) : null}
            <span className="icon-[solar--alt-arrow-down-linear] size-3.5 text-muted-foreground" aria-hidden />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-72" {...PLUGIN_SCOPE_PROPS}>
          <DropdownMenuLabel className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
            <span>{t("switcher.manageTitle")}</span>
            <span className="tabular-nums">{t("switcher.sitesCount", { count: sites.length })}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />

          {brands.length === 0 ? (
            <div className="px-3 py-4 text-center text-[12px] text-muted-foreground">{t("switcher.noSites")}</div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              {brands.map((brand, bIndex) => {
                const brandSites = sites.filter((s) => s.brandId === brand.id);
                return (
                  <div key={brand.id}>
                    {bIndex > 0 ? <DropdownMenuSeparator /> : null}
                    <div className="flex items-center justify-between px-2 py-1">
                      <button
                        type="button"
                        onClick={() => onSelectBrand(brand.id)}
                        className="text-[11px] font-medium text-muted-foreground hover:text-foreground truncate"
                      >
                        {brand.name}
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("switcher.editBrand")}
                          title={t("switcher.editBrand")}
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditBrand(brand);
                          }}
                        >
                          <span className="icon-[solar--pen-linear] size-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("switcher.deleteBrand")}
                          title={t("switcher.deleteBrand")}
                          className="hover:text-destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteBrand(brand.id);
                          }}
                        >
                          <span className="icon-[solar--trash-bin-minimalistic-linear] size-3" />
                        </Button>
                      </div>
                    </div>

                    {brandSites.length === 0 ? (
                      <div className="px-3 py-1 text-[11px] text-muted-foreground/70">{t("switcher.noSitesInBrand")}</div>
                    ) : (
                      brandSites.map((site) => {
                        const selected = site.id === activeSite?.id;
                        const snap = snapshots[site.id];
                        return (
                          <DropdownMenuItem
                            key={site.id}
                            onSelect={() => onSelectSite(site.id)}
                            className="flex items-center justify-between gap-2 py-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className={cn("size-1.5 rounded-full shrink-0", dotTone(snap?.healthScore))} />
                              <div className="min-w-0">
                                <div className={cn("text-[12px] truncate", selected ? "font-semibold text-foreground" : "text-foreground/90")}>
                                  {site.name}
                                </div>
                                <div className="text-[11px] text-muted-foreground truncate">{site.domain}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {snap ? (
                                <span className="text-[11px] tabular-nums text-muted-foreground">{snap.healthScore}</span>
                              ) : null}
                              <button
                                type="button"
                                aria-label={t("switcher.editSite")}
                                title={t("switcher.editSite")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditSite(site);
                                }}
                                className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-accent"
                              >
                                <span className="icon-[solar--pen-linear] size-3" />
                              </button>
                              <button
                                type="button"
                                aria-label={t("switcher.deleteSite")}
                                title={t("switcher.deleteSite")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteSite(site.id);
                                }}
                                className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                              >
                                <span className="icon-[solar--trash-bin-minimalistic-linear] size-3" />
                              </button>
                            </div>
                          </DropdownMenuItem>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onAddSite} className="gap-2">
            <span className="icon-[solar--add-circle-linear] size-3.5 text-muted-foreground" />
            <span>{t("switcher.addSite")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onAddBrand} className="gap-2">
            <span className="icon-[solar--buildings-2-linear] size-3.5 text-muted-foreground" />
            <span>{t("switcher.addBrand")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {activeSite ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("switcher.editSite")}
          title={t("switcher.editSite")}
          onClick={() => onEditSite(activeSite)}
        >
          <span className="icon-[solar--pen-linear] size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

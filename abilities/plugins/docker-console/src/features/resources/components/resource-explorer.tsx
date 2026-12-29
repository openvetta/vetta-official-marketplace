import { useTranslation } from "@vetta-org/plugin-sdk";
import { SegmentedControl } from "@vetta-org/theme-ui/plugin-ui";
import type { ReactElement } from "react";
import type { ContainerSummary, DiskUsage, ImageSummary, NetworkSummary, VolumeSummary } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { RESOURCE_SECTIONS, type ResourceSection } from "../services/resource-sections";
import { BuildCacheTable } from "./build-cache-table";
import { ImageTable } from "./image-table";
import { NetworkTable } from "./network-table";
import { VolumeTable } from "./volume-table";

const TAB_KEYS: Record<ResourceSection, string> = {
  images: "resources.tab.images",
  volumes: "resources.tab.volumes",
  networks: "resources.tab.networks",
  "build-cache": "resources.tab.buildCache"
};

const TAB_ICONS: Record<ResourceSection, string> = {
  images: "icon-[solar--layers-minimalistic-linear]",
  volumes: "icon-[solar--database-linear]",
  networks: "icon-[solar--share-circle-linear]",
  "build-cache": "icon-[solar--archive-minimalistic-linear]"
};

export function ResourceExplorer({ section, onSectionChange, disk, networks, containers, pendingKey, canCleanBuildCache, onDeleteImage, onDeleteVolume, onDeleteNetwork, onPullImage, onCleanBuildCache }: {
  section: ResourceSection;
  onSectionChange: (section: ResourceSection) => void;
  disk: DiskUsage;
  networks: readonly NetworkSummary[];
  containers: readonly ContainerSummary[];
  pendingKey: string | null;
  canCleanBuildCache: boolean;
  onDeleteImage: (image: ImageSummary) => void;
  onDeleteVolume: (volume: VolumeSummary) => void;
  onDeleteNetwork: (network: NetworkSummary) => void;
  onPullImage: (image: ImageSummary) => void;
  onCleanBuildCache: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const counts: Record<ResourceSection, number> = {
    images: disk.images.length,
    volumes: disk.volumes.length,
    networks: networks.length,
    "build-cache": disk.buildCache.length
  };
  const items = RESOURCE_SECTIONS.map((key) => ({
    key,
    label: t(TAB_KEYS[key]),
    icon: TAB_ICONS[key],
    count: counts[key]
  }));

  return (
    <section className="min-w-0">
      <SectionHeading title={t("resources.section.explorer")}>
        <SegmentedControl<ResourceSection> items={items} value={section} onChange={onSectionChange} />
      </SectionHeading>
      <div className="pt-1">
        {section === "images" ? (
          <ImageTable images={disk.images} containers={containers} pendingKey={pendingKey} onDelete={onDeleteImage} onPull={onPullImage} />
        ) : null}
        {section === "volumes" ? (
          <VolumeTable volumes={disk.volumes} containers={containers} pendingKey={pendingKey} onDelete={onDeleteVolume} />
        ) : null}
        {section === "networks" ? (
          <NetworkTable networks={networks} containers={containers} pendingKey={pendingKey} onDelete={onDeleteNetwork} />
        ) : null}
        {section === "build-cache" ? (
          <BuildCacheTable entries={disk.buildCache} pendingKey={pendingKey} canClean={canCleanBuildCache} onClean={onCleanBuildCache} />
        ) : null}
      </div>
    </section>
  );
}

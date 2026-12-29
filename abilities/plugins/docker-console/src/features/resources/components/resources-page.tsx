import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import { useCallback, useMemo, useState, type ReactElement } from "react";
import type { ConsoleDeck, WorkspaceParams } from "../../../console-deck";
import { operationCommand, type DockerOperation } from "../../../domain/docker-operations";
import type { ImageSummary, NetworkSummary, VolumeSummary } from "../../../domain/docker-types";
import { EmptyState } from "../../../shared/components/empty-state";
import { SectionHeading } from "../../../shared/components/section-heading";
import { formatDiskBytes } from "../../../shared/formatters/quantities";
import { useResourceActions } from "../hooks/use-resource-actions";
import { useResourceView } from "../hooks/use-resource-view";
import { cleanupPlan, imageLabel, imageReference, type CleanupSuggestion } from "../services/cleanup-plan";
import { displayVolumeName } from "../services/resource-labels";
import { parseResourceSection } from "../services/resource-sections";
import { CleanupSuggestions } from "./cleanup-suggestions";
import { ResourceConfirmDialog } from "./resource-confirm-dialog";
import { ResourceExplorer } from "./resource-explorer";
import { StorageSummary } from "./storage-summary";

type ConfirmState =
  | { kind: "prune"; suggestion: CleanupSuggestion }
  | { kind: "remove-image"; image: ImageSummary }
  | { kind: "remove-volume"; volume: VolumeSummary }
  | { kind: "remove-network"; network: NetworkSummary };

interface ConfirmCopy {
  key: string;
  title: string;
  description: string;
  command: string;
  confirmLabel: string;
  items?: readonly string[];
  itemsHeading?: string;
  onConfirm: () => void;
}

export function ResourcesPage({ deck, params }: { deck: ConsoleDeck; params: WorkspaceParams }): ReactElement {
  const { t } = useTranslation();
  const { resources, containers, refresh } = useResourceView(deck);
  const { pendingKey, run } = useResourceActions(deck);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const section = parseResourceSection(params.section);
  const disk = resources.disk;
  const networks = resources.networks;

  const suggestions = useMemo(
    () => (disk ? cleanupPlan(disk, containers, networks) : []),
    [disk, containers, networks]
  );
  const buildCacheSuggestion = suggestions.find((suggestion) => suggestion.target === "build-cache");

  const handleSectionChange = useCallback((next: typeof section) => {
    deck.open({ tab: "resources", section: next });
  }, [deck]);

  const askAgent = useCallback(() => {
    void deck.handToAgent(t("resources.agentPrompt"), null);
  }, [deck, t]);

  const pullImage = useCallback((image: ImageSummary) => {
    const reference = imageReference(image);
    void run({
      key: `pull-image:${reference}`,
      operation: { kind: "pull-image", reference },
      successMessage: () => t("resources.action.pulled", { name: imageLabel(image) })
    });
  }, [run, t]);

  const confirmCopy = useMemo((): ConfirmCopy | null => {
    if (!confirm) return null;
    if (confirm.kind === "prune") {
      const { suggestion } = confirm;
      const operation: DockerOperation = { kind: "prune", target: suggestion.target };
      const title = t(`resources.suggestion.${suggestion.target}.title`);
      const consequence = t(`resources.suggestion.${suggestion.target}.consequence`);
      const note = suggestion.target === "networks"
        ? t("resources.dialog.noSpaceNote")
        : suggestion.bound === "at-least"
          ? t("resources.dialog.reclaimAtLeast", { size: formatDiskBytes(suggestion.reclaimableBytes) })
          : suggestion.bound === "at-most"
            ? t("resources.dialog.reclaimAtMost", { size: formatDiskBytes(suggestion.reclaimableBytes) })
            : t("resources.dialog.reclaimNote", { size: formatDiskBytes(suggestion.reclaimableBytes) });
      return {
        key: `prune:${suggestion.target}`,
        title: t("resources.dialog.pruneTitle", { name: title }),
        description: t("resources.dialog.compose", { first: consequence, second: note }),
        command: operationCommand(operation),
        confirmLabel: t("resources.dialog.confirmCleanup"),
        items: suggestion.items,
        itemsHeading: t("resources.dialog.itemsHeading", { count: suggestion.items.length }),
        onConfirm: () => {
          void run({
            key: `prune:${suggestion.target}`,
            operation,
            successMessage: (reclaimed) => reclaimed === null
              ? t("resources.action.cleanedNoSize")
              : t("resources.action.cleaned", { size: formatDiskBytes(reclaimed) })
          });
        }
      };
    }
    if (confirm.kind === "remove-image") {
      const { image } = confirm;
      const label = image.repository
        ? image.tag
          ? imageLabel(image)
          : t("resources.image.noTagName", { name: image.repository })
        : imageLabel(image);
      const operation: DockerOperation = { kind: "remove-image", id: image.id, reference: imageReference(image), force: false };
      return {
        key: `remove-image:${image.id}`,
        title: t("resources.dialog.deleteImageTitle", { name: label }),
        description: t("resources.dialog.deleteImageBody"),
        command: operationCommand(operation),
        confirmLabel: t("resources.dialog.confirmDelete"),
        onConfirm: () => {
          void run({
            key: `remove-image:${image.id}`,
            operation,
            successMessage: () => t("resources.action.deletedImage", { name: label })
          });
        }
      };
    }
    if (confirm.kind === "remove-volume") {
      const { volume } = confirm;
      const operation: DockerOperation = { kind: "remove-volume", name: volume.name };
      const titleKey = volume.anonymous ? "resources.dialog.deleteVolumeTitle" : "resources.dialog.deleteNamedVolumeTitle";
      const bodyKey = volume.anonymous ? "resources.dialog.deleteVolumeBody" : "resources.dialog.deleteNamedVolumeBody";
      const confirmKey = volume.anonymous ? "resources.dialog.confirmDelete" : "resources.dialog.deleteNamedVolumeConfirm";
      return {
        key: `remove-volume:${volume.name}`,
        title: t(titleKey, { name: displayVolumeName(volume.name) }),
        description: t(bodyKey),
        command: operationCommand(operation),
        confirmLabel: t(confirmKey),
        onConfirm: () => {
          void run({
            key: `remove-volume:${volume.name}`,
            operation,
            successMessage: () => t("resources.action.deletedVolume", { name: displayVolumeName(volume.name) })
          });
        }
      };
    }
    const { network } = confirm;
    const operation: DockerOperation = { kind: "remove-network", name: network.name };
    return {
      key: `remove-network:${network.name}`,
      title: t("resources.dialog.deleteNetworkTitle", { name: network.name }),
      description: t("resources.dialog.deleteNetworkBody"),
      command: operationCommand(operation),
      confirmLabel: t("resources.dialog.confirmDelete"),
      onConfirm: () => {
        void run({
          key: `remove-network:${network.name}`,
          operation,
          successMessage: () => t("resources.action.deletedNetwork", { name: network.name })
        });
      }
    };
  }, [confirm, run, t]);

  if (!disk) {
    if (resources.status === "failed") {
      return (
        <div className="h-full min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1400px] px-5 py-4">
            <SectionHeading title={t("resources.section.usage")} />
            <EmptyState icon="icon-[solar--danger-triangle-linear]" title={t("resources.error.title")} detail={t("resources.error.detail")}>
              <Button variant="secondary" size="sm" onClick={refresh}>{t("common.retry")}</Button>
            </EmptyState>
          </div>
        </div>
      );
    }
    return (
      <div className="h-full min-h-0 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1400px] px-5 py-4">
          <SectionHeading title={t("resources.section.usage")} />
          <div className="flex flex-col gap-5 pt-4">
            <div className="max-w-3xl animate-pulse">
              <div className="h-8 w-40 rounded-md bg-foreground/[0.06]" />
              <div className="mt-4 h-2.5 w-full rounded-full bg-foreground/[0.06]" />
              <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
                {[0, 1, 2, 3].map((index) => <div key={index} className="h-3.5 rounded bg-foreground/[0.05]" />)}
              </div>
            </div>
            <div className="flex items-center gap-2.5 text-[12px] text-muted-foreground">
              <Spin size="sm" className="text-muted-foreground" />
              <span>{t("resources.loading.title")}</span>
              <span className="text-muted-foreground/70">{t("resources.loading.detail")}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-5 py-4">
        <StorageSummary resources={resources} containers={containers} networks={networks} onRefresh={refresh} />
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <CleanupSuggestions
            suggestions={suggestions}
            pendingKey={pendingKey}
            onPrune={(suggestion) => setConfirm({ kind: "prune", suggestion })}
            onAskAgent={askAgent}
          />
          <ResourceExplorer
            section={section}
            onSectionChange={handleSectionChange}
            disk={disk}
            networks={networks}
            containers={containers}
            pendingKey={pendingKey}
            canCleanBuildCache={Boolean(buildCacheSuggestion)}
            onDeleteImage={(image) => setConfirm({ kind: "remove-image", image })}
            onDeleteVolume={(volume) => setConfirm({ kind: "remove-volume", volume })}
            onDeleteNetwork={(network) => setConfirm({ kind: "remove-network", network })}
            onPullImage={pullImage}
            onCleanBuildCache={() => {
              if (buildCacheSuggestion) setConfirm({ kind: "prune", suggestion: buildCacheSuggestion });
            }}
          />
        </div>
      </div>
      {confirmCopy ? (
        <ResourceConfirmDialog
          key={confirmCopy.key}
          open
          title={confirmCopy.title}
          description={confirmCopy.description}
          command={confirmCopy.command}
          confirmLabel={confirmCopy.confirmLabel}
          items={confirmCopy.items}
          itemsHeading={confirmCopy.itemsHeading}
          onConfirm={confirmCopy.onConfirm}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}

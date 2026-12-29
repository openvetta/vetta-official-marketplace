import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import { EmptyState } from "../../../shared/components/empty-state";

export function ContainerDetailEmpty({ loading, requested }: { loading: boolean; requested: boolean }): ReactElement {
  const { t } = useTranslation();
  if (loading) return <EmptyState icon="icon-[solar--box-minimalistic-linear]" title={t("containers.detail.loading")} />;
  if (requested) {
    return (
      <EmptyState
        icon="icon-[solar--box-minimalistic-linear]"
        title={t("containers.detail.missing.title")}
        detail={t("containers.detail.missing.detail")}
      />
    );
  }
  return (
    <EmptyState
      icon="icon-[solar--box-minimalistic-linear]"
      title={t("containers.detail.empty.title")}
      detail={t("containers.detail.empty.detail")}
    />
  );
}

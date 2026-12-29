import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ConsoleDeck } from "../../console-deck";
import type { DockerFailure } from "../../domain/docker-failure";
import { EmptyState } from "./empty-state";

/** Shown in place of a page when Docker cannot be reached. */
export function EngineNotice({ deck, failure }: { deck: ConsoleDeck; failure: DockerFailure | null }): ReactElement {
  const { t } = useTranslation();
  const kind = failure?.kind ?? "failed";
  const known = kind === "not-installed" || kind === "engine-unreachable" || kind === "permission" || kind === "disabled" ? kind : "failed";
  return (
    <EmptyState icon="icon-[solar--plug-circle-linear]" title={t(`engine.${known}.title`)} detail={known === "failed" ? failure?.detail : t(`engine.${known}.detail`)}>
      <Button variant="secondary" size="sm" onClick={() => deck.store.reset()}>{t("common.retry")}</Button>
      {known === "not-installed" ? <Button variant="ghost" size="sm" onClick={() => deck.openExternal("https://docs.docker.com/get-started/get-docker/")}>{t("engine.install")}</Button> : null}
    </EmptyState>
  );
}

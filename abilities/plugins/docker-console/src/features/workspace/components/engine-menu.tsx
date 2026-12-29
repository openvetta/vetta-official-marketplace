import { useTranslation } from "@vetta-org/plugin-sdk";
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger
} from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { DockerContext } from "../../../domain/docker-types";
import { StatusDot } from "../../../shared/components/status-dot";
import { useObservable } from "../../../shared/state/observable";
import { switchEngine } from "../services/engine-switch";

const FOLLOW_CLI = "";

/** Which Docker engine is being watched, and a way to switch. */
export function EngineMenu({ deck }: { deck: ConsoleDeck }): ReactElement {
  const { t } = useTranslation();
  const { status, engine } = useObservable(deck.store.state);
  const { contextName } = useObservable(deck.settings.state);
  const [contexts, setContexts] = useState<DockerContext[]>([]);
  const current = contexts.find((context) => context.current);

  const choose = (value: string): void => switchEngine(deck, value === FOLLOW_CLI ? null : value);

  return (
    <DropdownMenu onOpenChange={(open) => { if (open) void deck.client.contexts().then(setContexts, (error: unknown) => deck.reportError("error.contexts", error)); }}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <StatusDot tone={status === "ready" ? "ok" : status === "loading" ? "busy" : "danger"} label={t(`engine.status.${status}`)} />
          {engine?.operatingSystem || contextName || t("engine.title")}
          {engine ? <span className="font-mono text-[11px] text-muted-foreground">{engine.serverVersion}</span> : null}
          <span aria-hidden="true" className="icon-[solar--alt-arrow-down-linear] size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("engine.choose")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={contextName ?? FOLLOW_CLI} onValueChange={choose}>
          <DropdownMenuRadioItem value={FOLLOW_CLI}>{current ? t("engine.followNamed", { name: current.name }) : t("engine.follow")}</DropdownMenuRadioItem>
          {contexts.map((context) => <DropdownMenuRadioItem key={context.name} value={context.name}>{context.name}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

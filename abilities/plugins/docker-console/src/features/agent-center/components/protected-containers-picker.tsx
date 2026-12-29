import { useTranslation } from "@vetta-org/plugin-sdk";
import { Input } from "@vetta-org/ui";
import { type ReactElement, useMemo, useState } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary } from "../../../domain/docker-types";
import { StatusDot } from "../../../shared/components/status-dot";
import { containerTone } from "../../../shared/state/container-tone";

export function ProtectedContainersPicker({ deck, containers, selected, loading = false }: {
  deck: ConsoleDeck;
  containers: readonly ContainerSummary[];
  selected: readonly string[];
  loading?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");

  const entries = useMemo(() => {
    const byName = new Map<string, ContainerSummary | null>(containers.map((container) => [container.name, container] as const));
    for (const name of selected) if (!byName.has(name)) byName.set(name, null);
    return [...byName.entries()]
      .map(([name, container]) => ({ name, container }))
      .sort((left, right) => {
        const leftSelected = selected.includes(left.name) ? 0 : 1;
        const rightSelected = selected.includes(right.name) ? 0 : 1;
        return leftSelected - rightSelected || left.name.localeCompare(right.name);
      });
  }, [containers, selected]);

  const needle = query.trim().toLowerCase();
  const visible = needle ? entries.filter((entry) => entry.name.toLowerCase().includes(needle)) : entries;

  const toggle = (name: string): void => {
    const current = deck.settings.current().protectedContainers;
    const next = current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
    void deck.settings.update({ protectedContainers: next });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">{t("agent.settings.protected.selected", { count: selected.length })}</span>
      </div>
      <div className="relative">
        <span aria-hidden="true" className="icon-[solar--magnifier-linear] pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("agent.settings.protected.search")}
          aria-label={t("agent.settings.protected.search")}
          className="h-7 bg-secondary pl-8 text-[12px]"
        />
      </div>
      {visible.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{entries.length === 0 ? t(loading ? "agent.loading" : "agent.settings.protected.offline") : t("agent.settings.protected.empty")}</p>
      ) : (
        <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto pr-1">
          {visible.map(({ name, container }) => {
            const checked = selected.includes(name);
            return (
              <li key={name}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12px] transition-colors hover:bg-accent/40">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(name)}
                    className="size-3.5 shrink-0 accent-primary"
                  />
                  {container ? <StatusDot tone={containerTone(container)} /> : null}
                  <span className={`min-w-0 flex-1 truncate ${checked ? "text-foreground" : "text-foreground/80"}`}>{name}</span>
                  {container ? <span className="shrink-0 text-[11px] text-muted-foreground">{t(`agent.containerState.${container.state}`)}</span> : null}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

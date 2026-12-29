import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement, ReactNode } from "react";
import type { ConsoleDeck } from "../../../console-deck";
import type { ContainerSummary } from "../../../domain/docker-types";
import { SectionHeading } from "../../../shared/components/section-heading";
import { formatRelative } from "../../../shared/formatters/local-time";
import { formatBytes } from "../../../shared/formatters/quantities";
import { containerTone, TONE_TEXT } from "../../../shared/state/container-tone";
import { ContainerEnvironmentPanel } from "./container-environment-panel";

function Row({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1 text-[12px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-mono tabular-nums text-foreground/90">{children}</dd>
    </div>
  );
}

export function ContainerConfigSection({ deck, container }: { deck: ConsoleDeck; container: ContainerSummary }): ReactElement {
  const { t, locale } = useTranslation();
  const compose = container.compose;
  const health = container.health;
  const latestHealth = container.healthLog.at(-1) ?? null;
  const healthTone = health === "healthy" ? "ok" : health === "unhealthy" ? "danger" : "busy";

  return (
    <div className="h-full overflow-y-auto px-5 py-4">
      <div className="flex flex-col gap-6">
        <section>
          <SectionHeading title={t("containers.config.ports")} count={container.ports.length} />
          {container.ports.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.portsEmpty")}</p>
          ) : (
            <div className="mt-1.5">
              {container.ports.map((port) => {
                const published = port.hostPort !== null;
                const openable = published && port.protocol.toLowerCase() === "tcp";
                const host = port.hostPort;
                return (
                  <div key={`${port.containerPort}/${port.protocol}/${port.hostIp ?? ""}/${host ?? ""}`} className="flex items-center justify-between gap-3 py-1 text-[12px]">
                    <span className="min-w-0 font-mono tabular-nums text-foreground/90">
                      {published ? `${port.hostIp ? `${port.hostIp}:` : ""}${host}` : "—"}
                      <span className="mx-1.5 text-muted-foreground/50">→</span>
                      {port.containerPort}/{port.protocol}
                    </span>
                    {openable ? (
                      <button
                        type="button"
                        onClick={() => deck.openExternal(`http://localhost:${host}`)}
                        title={`http://localhost:${host}`}
                        aria-label={t("containers.config.openPort", { port: host ?? "" })}
                        className="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 font-mono text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span aria-hidden="true" className="icon-[solar--square-top-up-linear] size-3.5" />
                        localhost:{host}
                      </button>
                    ) : published ? null : (
                      <span className="shrink-0 text-[11px] text-muted-foreground/60">{t("containers.config.unpublished")}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section>
          <SectionHeading title={t("containers.config.mounts")} count={container.mounts.length} />
          {container.mounts.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.mountsEmpty")}</p>
          ) : (
            <div className="mt-1.5 flex flex-col gap-1.5">
              {container.mounts.map((mount, index) => (
                <div key={`${mount.destination}-${index}`} className="flex flex-col gap-0.5 py-0.5 text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{mount.type}</span>
                    {mount.readOnly ? <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground">{t("containers.config.readOnly")}</span> : null}
                    <span className="min-w-0 flex-1 truncate font-mono text-foreground/90" title={mount.source}>{mount.name ?? mount.source}</span>
                  </div>
                  <div className="truncate pl-1 font-mono text-[11px] text-muted-foreground" title={mount.destination}>
                    <span className="text-muted-foreground/50">→ </span>{mount.destination}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionHeading title={t("containers.config.networks")} count={container.networks.length} />
          {container.networks.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.networksEmpty")}</p>
          ) : (
            <div className="mt-1.5">
              {container.networks.map((network) => (
                <div key={network.name} className="flex items-baseline justify-between gap-3 py-1 text-[12px]">
                  <span className="truncate text-foreground/90">{network.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {network.ipAddress ?? "—"}{network.aliases.length ? ` · ${network.aliases.join(", ")}` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionHeading title={t("containers.config.runtime")} />
          <dl className="mt-1.5">
            <Row label={t("containers.config.restartPolicy")}>{container.restartPolicy || "no"}</Row>
            <Row label={t("containers.config.memoryLimit")}>
              {container.memoryLimitBytes > 0 ? formatBytes(container.memoryLimitBytes) : t("containers.limits.unlimited")}
            </Row>
            <Row label={t("containers.config.cpuLimit")}>
              {container.cpuLimit > 0 ? t("containers.config.cpuValue", { value: container.cpuLimit }) : t("containers.limits.unlimited")}
            </Row>
            <Row label={t("containers.config.privileged")}>{container.privileged ? t("containers.config.yes") : t("containers.config.no")}</Row>
            <Row label={t("containers.config.networkMode")}>{container.networkMode}</Row>
            <Row label={t("containers.config.exitCode")}>{container.exitCode}</Row>
            {container.oomKilled ? <Row label={t("containers.config.oomKilled")}>{t("containers.config.yes")}</Row> : null}
          </dl>
        </section>

        <section>
          <SectionHeading title={t("containers.config.health")} />
          {health === null ? (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.healthNone")}</p>
          ) : (
            <div className="mt-2 flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3 text-[12px]">
                <span className={`font-medium ${TONE_TEXT[containerTone(container) === "danger" ? "danger" : healthTone]}`}>{t(`containers.health.${health}`)}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {container.healthFailingStreak > 0 ? t("containers.config.healthFailing", { count: container.healthFailingStreak }) : null}
                </span>
              </div>
              {latestHealth ? (
                <>
                  <div className="flex items-baseline justify-between gap-3 text-[11px] text-muted-foreground">
                    <span>{t("containers.config.healthLatest")}</span>
                    <span className="font-mono tabular-nums">
                      {t("containers.config.healthExit", { code: latestHealth.exitCode })}
                      {Number.isFinite(Date.parse(latestHealth.finishedAt)) ? ` · ${formatRelative(Date.parse(latestHealth.finishedAt), locale)}` : ""}
                    </span>
                  </div>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-foreground/[0.04] px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">
                    {latestHealth.output || t("containers.config.healthOutputEmpty")}
                  </pre>
                </>
              ) : null}
            </div>
          )}
        </section>

        <section>
          <SectionHeading title={t("containers.config.compose")} />
          {compose ? (
            <dl className="mt-1.5">
              <Row label={t("containers.config.composeProject")}>{compose.project}</Row>
              <Row label={t("containers.config.composeService")}>{compose.service}</Row>
              {compose.workingDir ? <Row label={t("containers.config.composeWorkingDir")}><span className="break-all text-[11.5px]">{compose.workingDir}</span></Row> : null}
              {compose.configFiles.length ? (
                <div className="flex flex-col gap-0.5 py-1 text-[12px]">
                  <dt className="text-muted-foreground">{t("containers.config.composeConfigFiles")}</dt>
                  {compose.configFiles.map((file) => (
                    <dd key={file} className="break-all font-mono text-[11.5px] text-foreground/90">{file}</dd>
                  ))}
                </div>
              ) : null}
              {compose.dependsOn.length ? <Row label={t("containers.config.composeDependsOn")}>{compose.dependsOn.join(", ")}</Row> : null}
            </dl>
          ) : (
            <p className="mt-2 text-[11.5px] text-muted-foreground">{t("containers.config.composeNone")}</p>
          )}
        </section>

        <ContainerEnvironmentPanel deck={deck} container={container} />
      </div>
    </div>
  );
}

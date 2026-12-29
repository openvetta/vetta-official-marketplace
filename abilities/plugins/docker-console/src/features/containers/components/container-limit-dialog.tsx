import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Spin } from "@vetta-org/ui";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { ContainerSummary } from "../../../domain/docker-types";
import { operationCommand, type DockerOperation } from "../../../domain/docker-operations";
import { CodeLine } from "../../../shared/components/code-line";
import { formatBytes } from "../../../shared/formatters/quantities";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

const MB = 1024 * 1024;

export interface LimitChange {
  memoryBytes?: number;
  cpus?: number;
}

export function ContainerLimitDialog({ open, container, onClose, onSubmit }: {
  open: boolean;
  container: ContainerSummary;
  onClose: () => void;
  onSubmit: (change: LimitChange) => Promise<boolean>;
}): ReactElement {
  const { t } = useTranslation();
  const [memoryMb, setMemoryMb] = useState("");
  const [cpu, setCpu] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMemoryMb(container.memoryLimitBytes > 0 ? String(Math.round(container.memoryLimitBytes / MB)) : "");
    setCpu(container.cpuLimit > 0 ? String(container.cpuLimit) : "");
    setBusy(false);
  }, [open, container.id, container.memoryLimitBytes, container.cpuLimit]);

  const memoryText = memoryMb.trim();
  const cpuText = cpu.trim();
  const memoryValue = memoryText === "" ? undefined : Number(memoryText);
  const cpuValue = cpuText === "" ? undefined : Number(cpuText);
  const memoryInvalid = memoryValue !== undefined && (!Number.isFinite(memoryValue) || memoryValue < 6);
  const cpuInvalid = cpuValue !== undefined && (!Number.isFinite(cpuValue) || cpuValue <= 0);
  const change: LimitChange = {
    ...(memoryValue !== undefined && !memoryInvalid ? { memoryBytes: Math.round(memoryValue * MB) } : {}),
    ...(cpuValue !== undefined && !cpuInvalid ? { cpus: cpuValue } : {})
  };
  const hasChange = change.memoryBytes !== undefined || change.cpus !== undefined;
  const valid = !memoryInvalid && !cpuInvalid && hasChange;

  const command = useMemo(() => {
    if (!valid) return null;
    const operation: DockerOperation = { kind: "update-container", container: { id: container.id, name: container.name }, ...change };
    try {
      return operationCommand(operation);
    } catch {
      return null;
    }
  }, [valid, container.id, container.name, change.memoryBytes, change.cpus]);

  const apply = async (): Promise<void> => {
    if (!valid || busy) return;
    setBusy(true);
    const done = await onSubmit(change);
    setBusy(false);
    if (done) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent showCloseButton={false} style={{ maxWidth: "min(28rem, calc(100% - 2rem))" }}>
        <DialogHeader>
          <DialogTitle>{t("containers.limits.title")}</DialogTitle>
          <DialogDescription>{t("containers.limits.description")}</DialogDescription>
        </DialogHeader>
        <div {...PLUGIN_SCOPE_PROPS}>
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <label htmlFor="container-limit-memory" className="text-[12px] font-medium text-foreground">{t("containers.limits.memory")}</label>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {t("containers.limits.current", { value: container.memoryLimitBytes > 0 ? formatBytes(container.memoryLimitBytes) : t("containers.limits.unlimited") })}
                </p>
              </div>
              <Input
                id="container-limit-memory"
                type="text"
                inputMode="numeric"
                value={memoryMb}
                placeholder={t("containers.limits.memoryPlaceholder")}
                onChange={(event) => setMemoryMb(event.target.value)}
                className="h-8 w-28 font-mono text-[12px] tabular-nums"
              />
            </div>
            {memoryInvalid ? <p className="-mt-2 text-[11px] text-red-600 dark:text-red-400">{t("containers.limits.memoryInvalid")}</p> : null}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <label htmlFor="container-limit-cpu" className="text-[12px] font-medium text-foreground">{t("containers.limits.cpu")}</label>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {t("containers.limits.current", { value: container.cpuLimit > 0 ? t("containers.config.cpuValue", { value: container.cpuLimit }) : t("containers.limits.unlimited") })}
                </p>
              </div>
              <Input
                id="container-limit-cpu"
                type="text"
                inputMode="decimal"
                value={cpu}
                placeholder={t("containers.limits.cpuPlaceholder")}
                onChange={(event) => setCpu(event.target.value)}
                className="h-8 w-28 font-mono text-[12px] tabular-nums"
              />
            </div>
            {cpuInvalid ? <p className="-mt-2 text-[11px] text-red-600 dark:text-red-400">{t("containers.limits.cpuInvalid")}</p> : null}
            {!valid && !memoryInvalid && !cpuInvalid ? (
              <p className="text-[11px] text-muted-foreground">{t("containers.limits.nothing")}</p>
            ) : null}
            {command ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted-foreground">{t("containers.limits.command")}</span>
                <CodeLine text={command} />
              </div>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!valid || busy} onClick={() => void apply()}>
            {busy ? <Spin size="sm" className="size-3.5" /> : null}
            {t("containers.limits.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

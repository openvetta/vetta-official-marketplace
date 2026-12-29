import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import { CodeLine } from "../../../shared/components/code-line";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

const PREVIEW_COUNT = 6;

/** Confirm dialog with the exact command and, for prunes, the objects Docker will delete. */
export function ResourceConfirmDialog({ open, title, description, command, confirmLabel, items, itemsHeading, onConfirm, onClose }: {
  open: boolean;
  title: string;
  description: string;
  command: string;
  confirmLabel: string;
  items?: readonly string[];
  itemsHeading?: string;
  onConfirm: () => void;
  onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const list = items ?? [];
  const groups = new Map<string, number>();
  for (const item of list) groups.set(item, (groups.get(item) ?? 0) + 1);
  const grouped = [...groups.entries()];
  const hidden = Math.max(grouped.length - PREVIEW_COUNT, 0);
  const shown = expanded ? grouped : grouped.slice(0, PREVIEW_COUNT);
  const close = (): void => {
    setExpanded(false);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent showCloseButton={false} style={{ maxWidth: "min(30rem, calc(100% - 2rem))" }}>
        <div {...PLUGIN_SCOPE_PROPS} style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "1.25rem" }}>
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{description}</DialogDescription>
          </DialogHeader>

          {list.length || command ? (
            <div style={{ minWidth: 0 }} className="flex min-w-0 flex-col gap-3">
              {list.length ? (
                <div style={{ minWidth: 0, maxWidth: "100%" }} className="flex min-w-0 flex-col gap-2">
                  {itemsHeading ? <p className="text-[11px] text-muted-foreground">{itemsHeading}</p> : null}
                  <ul style={{ minWidth: 0 }} className="flex max-h-48 w-full min-w-0 flex-col gap-1 overflow-y-auto pr-1">
                    {shown.map(([item, count]) => (
                      <li key={item} style={{ minWidth: 0 }} className="flex w-full min-w-0 items-start gap-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] leading-relaxed text-foreground/80" title={item}>{item}</span>
                        {count > 1 ? <span className="shrink-0 font-mono text-[10.5px] leading-relaxed text-muted-foreground/80">×{count}</span> : null}
                      </li>
                    ))}
                  </ul>
                  {hidden > 0 ? (
                    <Button variant="ghost" size="xs" className="self-start" onClick={() => setExpanded((value) => !value)}>
                      {expanded ? t("resources.dialog.collapse") : t("resources.dialog.expand", { count: list.length })}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {command ? <CodeLine text={command} /> : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
            <Button variant="destructive" onClick={() => { onConfirm(); close(); }}>{confirmLabel}</Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";
import { PLUGIN_SCOPE_PROPS } from "../state/plugin-scope";
import { CodeLine } from "./code-line";

/** Asked before anything the user cannot undo. Shows the exact command. */
export function ConfirmDialog({ open, title, description, command, confirmLabel, destructive = true, children, onConfirm, onClose }: {
  open: boolean; title: string; description: string; command?: string; confirmLabel: string; destructive?: boolean; children?: ReactNode; onConfirm: () => void; onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent showCloseButton={false} style={{ maxWidth: "min(30rem, calc(100% - 2rem))", maxHeight: "calc(100dvh - 2rem)", gridTemplateRows: "auto minmax(0, 1fr) auto" }}>
        <DialogHeader style={{ minWidth: 0 }}>
          <DialogTitle style={{ overflowWrap: "anywhere" }}>{title}</DialogTitle>
        </DialogHeader>
        <div {...PLUGIN_SCOPE_PROPS} style={{ minWidth: 0, overflowY: "auto" }}>
          <div className="flex min-w-0 flex-col gap-3">
            <DialogDescription style={{ overflowWrap: "anywhere" }}>{description}</DialogDescription>
            {children}
            {command ? <CodeLine text={command} /> : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant={destructive ? "destructive" : "primary"} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useState } from "react";
import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingRow } from "@vetta-org/theme-ui/plugin-ui";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  INPUT_FILL_CLASS,
  Input,
  TEXTAREA_FILL_CLASS,
  cn,
} from "@vetta-org/ui";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

export interface SecretKeyRowProps {
  title: string;
  description?: string;
  placeholder: string;
  configured: boolean;
  multiline?: boolean;
  border?: boolean;
  onSave: (value: string) => Promise<void>;
  onClear?: () => Promise<void>;
}

/**
 * Matches Vetta's `web-access` KeyRow: one clean SettingRow that opens a native Dialog
 * to enter or rotate a secret, avoiding walls of permanently visible password fields.
 */
export function SecretKeyRow({
  title,
  description,
  placeholder,
  configured,
  multiline = false,
  border = true,
  onSave,
  onClear,
}: SecretKeyRowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setValue("");
  };

  const handleSave = async () => {
    if (!value.trim()) return;
    setBusy(true);
    try {
      await onSave(value.trim());
      close();
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (!onClear) return;
    setBusy(true);
    try {
      await onClear();
      close();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingRow title={title} description={description} border={border}>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {configured ? t("connections.configured") : t("connections.notConfigured")}
          </span>
          <Button type="button" variant="field" size="sm" onClick={() => setOpen(true)}>
            {configured ? t("overview.connectNow") : t("connections.save")}
          </Button>
        </div>
      </SettingRow>

      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent className="sm:max-w-md" {...PLUGIN_SCOPE_PROPS}>
          <div {...PLUGIN_SCOPE_PROPS} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {description ? <DialogDescription>{description}</DialogDescription> : null}
            </DialogHeader>
            {multiline ? (
              <textarea
                rows={5}
                autoFocus
                spellCheck={false}
                placeholder={placeholder}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className={cn(TEXTAREA_FILL_CLASS, "w-full rounded-lg px-3 py-2 text-[12px] font-mono")}
              />
            ) : (
              <Input
                type="password"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder={placeholder}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className={cn(INPUT_FILL_CLASS, "font-mono text-[12px]")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && value.trim() && !busy) void handleSave();
                }}
              />
            )}
            <DialogFooter>
              {configured && onClear ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => void handleClear()}
                >
                  {t("switcher.deleteSite")}
                </Button>
              ) : null}
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={close}>
                {t("dialog.cancel")}
              </Button>
              <Button type="button" variant="primary" size="sm" disabled={busy || !value.trim()} onClick={() => void handleSave()}>
                {t("dialog.confirm")}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

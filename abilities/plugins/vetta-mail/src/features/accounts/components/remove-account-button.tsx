import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Popover, PopoverBubbleContent, PopoverTrigger } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/plugin-scope";

export function RemoveAccountButton({ email, onRemove }: { email: string; onRemove: () => void }): ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("accounts.remove", { email })} title={t("accounts.remove", { email })}>
          <span aria-hidden="true" className="icon-[solar--trash-bin-trash-linear] size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverBubbleContent side="bottom" align="end" style={{ width: "16rem" }}>
        <div {...PLUGIN_SCOPE_PROPS}>
          <div className="flex flex-col gap-3 p-3">
            <p className="text-[12px] leading-relaxed text-foreground">{t("accounts.removeHint")}</p>
            <div className="flex justify-end gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
              <Button variant="destructive" size="sm" onClick={() => { setOpen(false); onRemove(); }}>{t("accounts.confirmRemove")}</Button>
            </div>
          </div>
        </div>
      </PopoverBubbleContent>
    </Popover>
  );
}

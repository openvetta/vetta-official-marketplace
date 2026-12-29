import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@vetta-org/ui";
import type { ReactElement } from "react";

export function AccountMenu({ account, onDisconnect }: { account: string | null; onDisconnect: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={t("account.menu")}>
          <span aria-hidden="true" className="icon-[solar--user-circle-linear] size-4" />
          {account ?? t("account.connected")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent variant="glass" align="end">
        <DropdownMenuLabel>{t("account.disconnectHint")}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={onDisconnect}>{t("account.disconnect")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { MailCenter } from "../../../domain/mail-center";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/plugin-scope";
import { ConnectAccountForm } from "./connect-account-form";

/** `email` is empty for a new account, set to renew the password of an existing one, and undefined while closed. */
export function ConnectAccountDialog({ center, email, onClose }: { center: MailCenter; email: string | undefined; onClose: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <Dialog open={email !== undefined} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent style={{ maxWidth: "min(28rem, calc(100% - 2rem))", maxHeight: "calc(100% - 4rem)", overflowY: "auto" }}>
        <DialogHeader>
          <DialogTitle>{t(email ? "connect.renewTitle" : "connect.title")}</DialogTitle>
          <DialogDescription>{t("connect.subtitle")}</DialogDescription>
        </DialogHeader>
        <div {...PLUGIN_SCOPE_PROPS}>
          <ConnectAccountForm center={center} initialEmail={email} onConnected={onClose} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

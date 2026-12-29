import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Switch } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { MailAccountStatus } from "../../../../service/src/contract";
import type { MailAccount } from "../../../domain/account-store";
import { explainFailure } from "../../../domain/failure-text";
import type { MailCenter } from "../../../domain/mail-center";
import { ProviderMark } from "../../../shared/components/provider-mark";
import { RemoveAccountButton } from "./remove-account-button";

const DOT = { connected: "bg-emerald-500", connecting: "bg-muted-foreground/50 animate-pulse", error: "bg-destructive" } as const;

interface AccountRowProps {
  center: MailCenter;
  account: MailAccount;
  status: MailAccountStatus | undefined;
  onRenewPassword: () => void;
}

export function AccountRow({ center, account, status, onRenewPassword }: AccountRowProps): ReactElement {
  const { t } = useTranslation();
  const state = status?.state ?? "connecting";
  return (
    <li className="flex items-center gap-4 px-4 py-3.5">
      <ProviderMark email={account.email} imapHost={account.imap.host} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-foreground">{account.email}</p>
        <p className="mt-0.5 flex items-start gap-1.5 text-[12px] leading-relaxed text-muted-foreground">
          <span aria-hidden="true" className={`mt-[7px] size-1.5 shrink-0 rounded-full ${DOT[state]}`} />
          <span className="min-w-0">{status?.error ? explainFailure(center.t, status.error) : t(`accounts.state.${state}`)}</span>
        </p>
      </div>
      {status?.error?.code === "auth_failed" ? <Button variant="field" size="sm" onClick={onRenewPassword}>{t("accounts.renew")}</Button> : null}
      <label className="flex shrink-0 items-center gap-2 text-[12px] text-muted-foreground">
        {t("accounts.notify")}
        <Switch
          size="sm"
          checked={account.notify}
          onCheckedChange={(notify) => { void center.accounts.setNotify(account.id, notify).catch((error: unknown) => center.reportError("accounts.saveFailed", error)); }}
        />
      </label>
      <RemoveAccountButton email={account.email} onRemove={() => { void center.disconnect(account.id).catch((error: unknown) => center.reportError("accounts.removeFailed", error)); }} />
    </li>
  );
}

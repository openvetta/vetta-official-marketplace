import { useTranslation } from "@vetta-org/plugin-sdk";
import { SettingSection } from "@vetta-org/theme-ui/plugin-ui";
import type { ReactElement } from "react";
import type { MailCenter } from "../../../domain/mail-center";
import { ProblemNotice } from "../../../shared/components/problem-notice";
import { useMailCenter } from "../../../shared/use-mail-center";
import { AccountRow } from "./account-row";

export function AccountsPanel({ center, onConnect }: { center: MailCenter; onConnect: (email: string) => void }): ReactElement {
  const { t } = useTranslation();
  const { accounts = [], statuses, serviceError } = useMailCenter(center);
  return (
    <div className="h-full overflow-y-auto text-foreground">
      <div className="mx-auto w-full max-w-3xl px-6 py-8">
        {serviceError ? <div className="mb-4 px-4"><ProblemNotice>{t("service.failed", { reason: serviceError })}</ProblemNotice></div> : null}
        <SettingSection section={{ id: "vetta-mail-accounts", title: t("accounts.title") }}>
          <ul className="py-1.5">
            {accounts.map((account) => (
              <AccountRow key={account.id} center={center} account={account} status={statuses.get(account.id)} onRenewPassword={() => onConnect(account.email)} />
            ))}
          </ul>
        </SettingSection>
        <p className="px-4 text-[11px] leading-relaxed text-muted-foreground">{t("connect.privacy")}</p>
      </div>
    </div>
  );
}

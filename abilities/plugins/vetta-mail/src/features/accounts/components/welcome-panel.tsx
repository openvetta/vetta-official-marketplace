import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { MailCenter } from "../../../domain/mail-center";
import { ConnectAccountForm } from "./connect-account-form";

/** The whole view until the first mailbox is connected. */
export function WelcomePanel({ center }: { center: MailCenter }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="flex h-full overflow-y-auto text-foreground">
      <div className="m-auto w-full max-w-md px-6 py-10">
        <span aria-hidden="true" className="icon-[solar--letter-linear] size-8 text-foreground" />
        <h1 className="mt-4 text-[20px] font-semibold tracking-tight">{t("connect.title")}</h1>
        <p className="mb-8 mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{t("connect.subtitle")}</p>
        <ConnectAccountForm center={center} onConnected={() => center.openWorkspace({ tab: "inbox" })} />
      </div>
    </div>
  );
}

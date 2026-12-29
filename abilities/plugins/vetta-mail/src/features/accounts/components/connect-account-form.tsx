import { useTranslation } from "@vetta-org/plugin-sdk";
import { MotionSelect } from "@vetta-org/theme-ui/plugin-ui";
import { Button, Input, Spin } from "@vetta-org/ui";
import { useId, useState, type FormEvent, type ReactElement } from "react";
import type { MailAccount } from "../../../domain/account-store";
import type { MailCenter } from "../../../domain/mail-center";
import { MAIL_PROVIDERS, type MailProvider } from "../../../domain/mail-providers";
import { ProblemNotice } from "../../../shared/components/problem-notice";
import { SOFT_INPUT_CLASS } from "../../../shared/input-style";
import { useConnectAccount } from "../hooks/use-connect-account";
import { ConnectStep } from "./connect-step";
import { ServerFields } from "./server-fields";

interface ConnectAccountFormProps {
  center: MailCenter;
  /** Filled in when an existing account needs a new password. */
  initialEmail?: string;
  onConnected: (account: MailAccount) => void;
}

/** Address, one button to the page where the password is made, paste, done. Server details stay out of sight. */
export function ConnectAccountForm({ center, initialEmail = "", onConnected }: ConnectAccountFormProps): ReactElement {
  const { t } = useTranslation();
  const form = useConnectAccount(center, initialEmail, onConnected);
  const [showServers, setShowServers] = useState(false);
  const emailId = useId();
  const passwordId = useId();
  const { provider } = form;
  const ready = form.complete && !form.unsupported;
  const manual = form.needsProvider && !provider;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.canConnect) void form.connect();
  };
  return (
    <form onSubmit={submit}>
      <ol>
        <ConnectStep number={1} title={t("connect.email")} titleFor={emailId} ready>
          <Input id={emailId} className={SOFT_INPUT_CLASS} type="email" autoComplete="off" placeholder="name@gmail.com" value={form.email} onChange={(event) => form.changeEmail(event.target.value)} />
          {form.unsupported ? <ProblemNotice>{t("connect.unsupported")}</ProblemNotice> : null}
        </ConnectStep>
        <ConnectStep number={2} title={t(form.needsProvider ? "connect.provider" : "connect.getPassword")} ready={ready}>
          {ready && form.needsProvider ? (
            <MotionSelect
              aria-label={t("connect.provider")}
              triggerClassName="w-full bg-foreground/[0.05] hover:bg-foreground/[0.08]"
              value={form.chosenProvider}
              onValueChange={(value) => form.chooseProvider(value as MailProvider["id"] | "other")}
              options={[{ value: "other", label: t("connect.providerOther") }, ...MAIL_PROVIDERS.map(({ id }) => ({ value: id, label: t(`provider.${id}.name`) }))]}
            />
          ) : null}
          {ready && provider ? (
            <>
              <p className="text-[12px] leading-relaxed text-muted-foreground">{t(`provider.${provider.id}.how`)}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button type="button" variant="ghost" size="sm" className="bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.11]" onClick={() => center.openExternal(provider.passwordUrl)}>
                  {t(`provider.${provider.id}.open`)}
                  <span aria-hidden="true" className="icon-[solar--square-top-down-linear] size-3.5 text-muted-foreground" />
                </Button>
                {provider.prerequisiteUrl ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => center.openExternal(provider.prerequisiteUrl!)}>{t(`provider.${provider.id}.prerequisite`)}</Button>
                ) : null}
              </div>
            </>
          ) : null}
          {ready && (showServers || manual) ? <ServerFields servers={form.servers} onChange={form.editServers} /> : null}
        </ConnectStep>
        <ConnectStep number={3} title={provider ? t(`provider.${provider.id}.password`) : t("connect.password")} titleFor={passwordId} ready={ready} last>
          <Input id={passwordId} className={SOFT_INPUT_CLASS} type="password" autoComplete="off" disabled={!ready} placeholder={t("connect.passwordPlaceholder")} value={form.password} onChange={(event) => form.setPassword(event.target.value)} />
          {form.error ? <ProblemNotice>{form.error}</ProblemNotice> : null}
          <div className="flex items-center gap-1.5 pt-1">
            <Button type="submit" variant="primary" disabled={!form.canConnect}>
              {form.connecting ? <Spin size="sm" /> : null}
              {form.connecting ? t("connect.connecting") : t("connect.submit")}
            </Button>
            {ready && !showServers && !manual ? <Button type="button" variant="ghost" onClick={() => setShowServers(true)}>{t("connect.showServers")}</Button> : null}
          </div>
        </ConnectStep>
      </ol>
      <p className="mt-8 flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
        <span aria-hidden="true" className="icon-[solar--shield-check-linear] mt-0.5 size-3.5 shrink-0" />
        {t("connect.privacy")}
      </p>
    </form>
  );
}

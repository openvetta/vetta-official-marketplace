import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, Spin } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { DriveCenter } from "../../../domain/drive-center";
import { ProblemNotice } from "../../../shared/components/problem-notice";
import { useDriveCenter } from "../../../shared/use-drive-center";
import { CredentialsStep } from "./credentials-step";
import { SetupStep } from "./setup-step";

/** The whole view until Google Drive is connected, and again when Google asks for a new sign-in. */
export function WelcomePanel({ center }: { center: DriveCenter }): ReactElement {
  const { t } = useTranslation();
  const { status, connecting, problem } = useDriveCenter(center);
  const renewing = status?.needsReauth === true;
  const configured = status?.configured === true;
  return (
    <div className="flex h-full overflow-y-auto text-foreground">
      {/* Spacing comes from gaps: Vetta's own reset wins over margins this plugin alone uses. */}
      <div className="m-auto flex w-full max-w-md flex-col gap-8 px-6 py-10">
        <header className="flex flex-col gap-1.5">
          <span aria-hidden="true" className="icon-[simple-icons--googledrive] size-8" />
          <h1 className="pt-3 text-[20px] font-semibold tracking-tight">{t(renewing ? "connect.renewTitle" : "connect.title")}</h1>
          <p className="text-[13px] leading-relaxed text-muted-foreground">{t(renewing ? "connect.renewSubtitle" : "connect.subtitle")}</p>
        </header>
        <ol className="flex flex-col gap-7">
          <CredentialsStep center={center} configured={configured} />
          <SetupStep number={2} title={t("connect.step")} ready={configured}>
            <p className="text-[12px] leading-relaxed text-muted-foreground">{t("connect.stepHint")}</p>
            <div className="flex items-center gap-1.5">
              <Button variant="primary" disabled={!configured} onClick={() => void center.signIn()}>
                {connecting ? <Spin size="sm" /> : null}
                {t(connecting ? "connect.reopen" : "connect.submit")}
              </Button>
              {connecting ? <Button variant="ghost" onClick={() => center.cancelSignIn()}>{t("common.cancel")}</Button> : null}
            </div>
            {connecting ? <p role="status" className="text-[12px] text-muted-foreground">{t("connect.waiting")}</p> : null}
          </SetupStep>
        </ol>
        {problem ? <ProblemNotice>{problem}</ProblemNotice> : null}
        <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
          <span aria-hidden="true" className="icon-[solar--shield-check-linear] size-4 shrink-0" />
          {t("connect.privacy")}
        </p>
      </div>
    </div>
  );
}

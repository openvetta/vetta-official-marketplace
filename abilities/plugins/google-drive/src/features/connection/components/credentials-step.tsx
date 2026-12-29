import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useRef, useState, type ReactElement } from "react";
import type { DriveCenter } from "../../../domain/drive-center";
import { SetupStep } from "./setup-step";

export function CredentialsStep({ center, configured }: { center: DriveCenter; configured: boolean }): ReactElement {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState(false);
  const use = async (file: File | undefined) => {
    if (!file) return;
    await center.useCredentials(file);
    if (!center.getState().problem) setReplacing(false);
  };
  const saved = configured && !replacing;
  return (
    <SetupStep number={1} title={t("credentials.step")} ready done={saved}>
      <p className="text-[12px] leading-relaxed text-muted-foreground">{t(saved ? "credentials.saved" : "credentials.how")}</p>
      {saved ? <Button variant="ghost" size="sm" onClick={() => setReplacing(true)}>{t("credentials.replace")}</Button> : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => center.openCredentialsPage()}>
            {t("credentials.open")}
            <span aria-hidden="true" className="icon-[solar--square-top-down-linear] size-3.5 text-muted-foreground" />
          </Button>
          <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>{t("credentials.choose")}</Button>
          {replacing ? <Button variant="ghost" size="sm" onClick={() => setReplacing(false)}>{t("common.cancel")}</Button> : null}
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        aria-label={t("credentials.choose")}
        className="hidden"
        onChange={(event) => {
          void use(event.target.files?.[0]);
          // Choosing the same file again should count as a new choice.
          event.target.value = "";
        }}
      />
    </SetupStep>
  );
}

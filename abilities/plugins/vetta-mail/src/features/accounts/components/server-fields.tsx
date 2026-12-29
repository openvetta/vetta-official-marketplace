import { useTranslation } from "@vetta-org/plugin-sdk";
import { Input } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { MailServer } from "../../../../service/src/contract";
import { Field } from "../../../shared/components/field";
import { SOFT_INPUT_CLASS } from "../../../shared/input-style";
import type { ServerSettings } from "../hooks/use-connect-account";

function ServerField({ label, server, onChange }: { label: string; server: MailServer; onChange: (server: MailServer) => void }): ReactElement {
  const { t } = useTranslation();
  // These ports start in clear text and switch to TLS; everything else is TLS from the start.
  const secureFor = (port: number) => port !== 587 && port !== 143 && port !== 25;
  return (
    <div className="grid grid-cols-[1fr_5rem] gap-2">
      <Field label={label}>
        <Input className={SOFT_INPUT_CLASS} value={server.host} onChange={(event) => onChange({ ...server, host: event.target.value.trim() })} spellCheck={false} />
      </Field>
      <Field label={t("connect.port")}>
        <Input
          className={SOFT_INPUT_CLASS}
          inputMode="numeric"
          value={server.port || ""}
          onChange={(event) => { const port = Number(event.target.value.replace(/\D/gu, "")); onChange({ ...server, port, secure: secureFor(port) }); }}
        />
      </Field>
    </div>
  );
}

export function ServerFields({ servers, onChange }: { servers: ServerSettings; onChange: (servers: ServerSettings) => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <ServerField label={t("connect.imap")} server={servers.imap} onChange={(imap) => onChange({ ...servers, imap })} />
      <ServerField label={t("connect.smtp")} server={servers.smtp} onChange={(smtp) => onChange({ ...servers, smtp })} />
      <Field label={t("connect.proxy")} hint={t("connect.proxyHint")}>
        <Input className={SOFT_INPUT_CLASS} value={servers.proxy} placeholder="socks5://127.0.0.1:7890" onChange={(event) => onChange({ ...servers, proxy: event.target.value })} spellCheck={false} />
      </Field>
    </div>
  );
}

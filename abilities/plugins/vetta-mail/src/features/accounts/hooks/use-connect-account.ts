import { useState } from "react";
import type { MailServer } from "../../../../service/src/contract";
import type { MailAccount } from "../../../domain/account-store";
import { explainFailure } from "../../../domain/failure-text";
import { ConnectionTestError, type MailCenter } from "../../../domain/mail-center";
import { detectProvider, guessServers, isEmailAddress, isUnsupportedDomain, MAIL_PROVIDERS, normalizePassword, type MailProvider } from "../../../domain/mail-providers";

export interface ServerSettings {
  imap: MailServer;
  smtp: MailServer;
  proxy: string;
}

/** The connect form: which provider an address belongs to, the servers that follow from it, and signing in. */
export function useConnectAccount(center: MailCenter, initialEmail: string, onConnected: (account: MailAccount) => void) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [chosenProvider, chooseProvider] = useState<MailProvider["id"] | "other">();
  const [editedServers, editServers] = useState<ServerSettings>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();

  const complete = isEmailAddress(email);
  const detected = detectProvider(email);
  const provider = detected ?? MAIL_PROVIDERS.find((candidate) => candidate.id === chosenProvider);
  const servers: ServerSettings = editedServers ?? { ...(provider ?? guessServers(complete ? email : "")), proxy: "" };
  const unsupported = complete && isUnsupportedDomain(email);

  const changeEmail = (value: string) => {
    setEmail(value);
    setError(undefined);
    // Servers typed for one address say nothing about another.
    editServers(undefined);
  };

  const connect = async () => {
    setConnecting(true);
    setError(undefined);
    try {
      const address = email.trim();
      const { imap, smtp, proxy } = servers;
      const account = await center.connect(
        { email: address, username: address, imap, smtp, notify: true, ...(proxy.trim() ? { proxy: proxy.trim() } : {}) },
        normalizePassword(provider, password)
      );
      setEmail("");
      setPassword("");
      editServers(undefined);
      onConnected(account);
    } catch (reason) {
      if (reason instanceof ConnectionTestError) setError(explainFailure(center.t, reason.failure));
      else {
        center.reportError("connect.failed", reason);
        setError(center.explain(reason));
      }
    } finally {
      setConnecting(false);
    }
  };

  return {
    email, changeEmail, password, setPassword, complete, unsupported, provider, needsProvider: complete && !detected && !unsupported,
    chosenProvider: chosenProvider ?? "other", chooseProvider: (id: MailProvider["id"] | "other") => { chooseProvider(id); editServers(undefined); },
    servers, editServers, connecting, error,
    canConnect: complete && !unsupported && password.trim() !== "" && servers.imap.host !== "" && servers.smtp.host !== "" && !connecting,
    connect
  };
}

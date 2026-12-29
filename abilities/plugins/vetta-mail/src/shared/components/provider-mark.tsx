import type { ReactElement } from "react";
import { detectProvider, MAIL_PROVIDERS, type MailProvider } from "../../domain/mail-providers";

/** Official marks where the icon set has them; every other mailbox gets a plain envelope. */
const MARKS: Partial<Record<MailProvider["id"], string>> = {
  gmail: "icon-[simple-icons--gmail]",
  qq: "icon-[simple-icons--qq]",
  icloud: "icon-[simple-icons--icloud]",
  yahoo: "icon-[simple-icons--yahoo]"
};

export function ProviderMark({ email, imapHost, small = false }: { email: string; imapHost: string; small?: boolean }): ReactElement {
  const id = detectProvider(email)?.id ?? MAIL_PROVIDERS.find((provider) => provider.imap.host === imapHost)?.id;
  return <span aria-hidden="true" className={`${(id && MARKS[id]) ?? "icon-[solar--letter-linear]"} shrink-0 ${small ? "size-3 text-muted-foreground/70" : "size-4 text-foreground/80"}`} />;
}

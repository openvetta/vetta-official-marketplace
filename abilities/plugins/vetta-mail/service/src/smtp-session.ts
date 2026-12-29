import nodemailer from "nodemailer";
import type { MailAccountConfig, MailSendResult, OutgoingMail } from "./contract";
import { MailServiceError } from "./failures";
import { allowInsecure, overWorkingRoute } from "./routes";

function createTransport(account: MailAccountConfig, proxy: string | undefined) {
  return nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    requireTLS: !account.smtp.secure && !allowInsecure,
    auth: { user: account.username, pass: account.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    ...(proxy ? { proxy } : {}),
    ...(allowInsecure ? { tls: { rejectUnauthorized: false } } : {})
  });
}

export async function verifySmtp(account: MailAccountConfig): Promise<string | undefined> {
  return overWorkingRoute(account, async (proxy) => {
    const transport = createTransport(account, proxy);
    try {
      await transport.verify();
      return proxy;
    } finally {
      transport.close();
    }
  });
}

/**
 * Sends one message. The route is settled by a login first, so the send itself runs exactly once:
 * retrying a send that failed half way could deliver the mail twice.
 */
export async function sendMail(account: MailAccountConfig, mail: OutgoingMail): Promise<MailSendResult> {
  if (mail.to.length + (mail.cc?.length ?? 0) + (mail.bcc?.length ?? 0) === 0) throw new MailServiceError("invalid_request", "The message has no recipient.");
  const proxy = await verifySmtp(account);
  const transport = createTransport(account, proxy);
  try {
    const info = await transport.sendMail({
      from: account.displayName ? { name: account.displayName, address: account.email } : account.email,
      to: mail.to,
      cc: mail.cc,
      bcc: mail.bcc,
      subject: mail.subject,
      text: mail.text,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      disableFileAccess: true,
      disableUrlAccess: true
    });
    const list = (values: ReadonlyArray<string | { address: string }> | undefined) => (values ?? []).map((value) => (typeof value === "string" ? value : value.address));
    return { messageId: info.messageId, accepted: list(info.accepted), rejected: list(info.rejected) };
  } finally {
    transport.close();
  }
}

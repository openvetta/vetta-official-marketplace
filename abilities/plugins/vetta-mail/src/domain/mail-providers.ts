import type { MailServer } from "../../service/src/contract";

export interface MailProvider {
  id: "gmail" | "qq" | "exmail" | "netease" | "icloud" | "yahoo" | "fastmail";
  domains: readonly string[];
  imap: MailServer;
  smtp: MailServer;
  /** Where the user creates the password this plugin needs. */
  passwordUrl: string;
  /** Turning on what the password page depends on, when that is a page of its own. */
  prerequisiteUrl?: string;
}

const tls = (host: string, port: number): MailServer => ({ host, port, secure: true });

export const MAIL_PROVIDERS: readonly MailProvider[] = [
  {
    id: "gmail", domains: ["gmail.com", "googlemail.com"],
    imap: tls("imap.gmail.com", 993), smtp: tls("smtp.gmail.com", 465),
    passwordUrl: "https://myaccount.google.com/apppasswords", prerequisiteUrl: "https://myaccount.google.com/signinoptions/twosv"
  },
  {
    id: "qq", domains: ["qq.com", "vip.qq.com", "foxmail.com"],
    imap: tls("imap.qq.com", 993), smtp: tls("smtp.qq.com", 465), passwordUrl: "https://mail.qq.com"
  },
  {
    id: "netease", domains: ["163.com", "126.com", "yeah.net"],
    imap: tls("imap.163.com", 993), smtp: tls("smtp.163.com", 465), passwordUrl: "https://mail.163.com"
  },
  {
    id: "icloud", domains: ["icloud.com", "me.com", "mac.com"],
    imap: tls("imap.mail.me.com", 993), smtp: { host: "smtp.mail.me.com", port: 587, secure: false }, passwordUrl: "https://account.apple.com"
  },
  {
    id: "yahoo", domains: ["yahoo.com", "ymail.com"],
    imap: tls("imap.mail.yahoo.com", 993), smtp: tls("smtp.mail.yahoo.com", 465), passwordUrl: "https://login.yahoo.com/account/security"
  },
  {
    id: "fastmail", domains: ["fastmail.com", "fastmail.fm"],
    imap: tls("imap.fastmail.com", 993), smtp: tls("smtp.fastmail.com", 465), passwordUrl: "https://app.fastmail.com/settings/security"
  },
  {
    id: "exmail", domains: [],
    imap: tls("imap.exmail.qq.com", 993), smtp: tls("smtp.exmail.qq.com", 465), passwordUrl: "https://exmail.qq.com"
  }
];

/** Microsoft turned password sign-in off for these mailboxes, so no password can ever work here. */
const OAUTH_ONLY_DOMAINS = new Set(["outlook.com", "hotmail.com", "live.com", "msn.com"]);

export function domainOf(email: string): string {
  return email.trim().toLowerCase().split("@")[1] ?? "";
}

export function isEmailAddress(value: string): boolean {
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u.test(value.trim());
}

export function isUnsupportedDomain(email: string): boolean {
  return OAUTH_ONLY_DOMAINS.has(domainOf(email));
}

export function detectProvider(email: string): MailProvider | undefined {
  const domain = domainOf(email);
  const provider = MAIL_PROVIDERS.find((candidate) => candidate.domains.includes(domain));
  // NetEase runs each of its domains on its own servers.
  if (provider?.id !== "netease") return provider;
  return { ...provider, imap: tls(`imap.${domain}`, 993), smtp: tls(`smtp.${domain}`, 465), passwordUrl: domain === "yeah.net" ? "https://www.yeah.net" : `https://mail.${domain}` };
}

export function guessServers(email: string): { imap: MailServer; smtp: MailServer } {
  const domain = domainOf(email);
  return { imap: tls(domain && `imap.${domain}`, 993), smtp: tls(domain && `smtp.${domain}`, 465) };
}

/** Providers show app passwords in groups of four. The spaces are not part of the password. */
export function normalizePassword(provider: MailProvider | undefined, value: string): string {
  return provider ? value.replace(/\s+/gu, "") : value.trim();
}

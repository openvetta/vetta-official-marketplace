import type { MailAddress, MailMessage } from "../../service/src/contract";
import { isEmailAddress } from "./mail-providers";

export function formatAddress({ name, address }: MailAddress): string {
  return name && name !== address ? `"${name.replace(/["\\]/gu, "")}" <${address}>` : address;
}

/** The bare address in `someone@example.com` or `Someone <someone@example.com>`, or undefined when there is none. */
export function addressIn(recipient: string): string | undefined {
  const bracketed = /<([^<>]+)>\s*$/u.exec(recipient);
  const address = (bracketed?.[1] ?? recipient).trim();
  return isEmailAddress(address) ? address : undefined;
}

/** Display name and address of a recipient. Without a recognisable address the whole text counts as one, so nothing is hidden. */
export function nameIn(recipient: string): { name?: string; address: string } {
  const address = addressIn(recipient);
  if (!address) return { address: recipient };
  const name = recipient.replace(/<[^<>]+>\s*$/u, "").trim().replace(/^"|"$/gu, "");
  return name && name !== address ? { name, address } : { address };
}

/** Splits what a user typed into a recipient field. Commas inside a quoted name do not separate. */
export function splitRecipients(value: string): string[] {
  return (value.match(/(?:"[^"]*"|[^,;，；\n"])+/gu) ?? []).map((part) => part.trim()).filter(Boolean);
}

export function invalidRecipients(recipients: readonly string[]): string[] {
  return recipients.filter((recipient) => addressIn(recipient) === undefined);
}

/** Who a reply goes to. Replying to one's own mail continues the conversation with the people it was sent to. */
export function replyRecipients(message: MailMessage, ownAddress: string, replyAll: boolean): { to: string[]; cc: string[] } {
  const own = ownAddress.toLowerCase();
  const others = (list: readonly MailAddress[]) => list.filter(({ address }) => address.toLowerCase() !== own);
  const sentByUser = message.from.some(({ address }) => address.toLowerCase() === own);
  const to = sentByUser ? others(message.to) : message.replyTo.length > 0 ? message.replyTo : message.from;
  const taken = new Set(to.map(({ address }) => address.toLowerCase()));
  const cc = replyAll ? others(sentByUser ? message.cc : [...message.to, ...message.cc]).filter(({ address }) => !taken.has(address.toLowerCase())) : [];
  return { to: to.map(formatAddress), cc: cc.map(formatAddress) };
}

export function replySubject(subject: string): string {
  return /^(?:re|回复|答复)\s*[:：]/iu.test(subject) ? subject : `Re: ${subject}`;
}

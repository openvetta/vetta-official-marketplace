const SENSITIVE_NAME = /pass(word|wd|phrase)?|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|auth|cookie|session[-_]?key|encryption|salt|dsn|connection[-_]?string|license[-_]?key/iu;
const CREDENTIAL_URL = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]*):([^\s@/]+)@/giu;
const ASSIGNMENT = /\b([A-Za-z0-9_.-]*(?:password|passwd|passphrase|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential)[A-Za-z0-9_.-]*)(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&}|<>()]+)/giu;
// Process arguments pass secrets as `--flag value` as well. The flag must end in the sensitive word,
// so ordinary options such as `--token-file` stay readable.
const FLAG_SECRET = /(^|[\s"'`(])(-{1,2}[A-Za-z0-9_-]*(?:password|passwd|passphrase|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|pass))([ \t]*[=:][ \t]*|[ \t]+)("[^"]*"|'[^']*'|[^\s"'`;|&<>()]+)/giu;
// `$(...)`, backticks and `${...}` are code to run, not the secret itself; hiding them would hide a command.
const COMMAND_VALUE = /(?:\$\(|`|\$\{)/u;
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu;
const KNOWN_TOKEN = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*)/gu;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu;
// A process output tail may start in the middle of the key body, keeping only the end marker.
const PRIVATE_KEY_TAIL = /^(?:[A-Za-z0-9+/=]+[ \t]*\r?\n)+[ \t]*-----END [A-Z ]*PRIVATE KEY-----/gmu;

export const REDACTED = "••••••";

export function isSensitiveVariable(name: string, value = ""): boolean {
  if (SENSITIVE_NAME.test(name)) return true;
  return redactText(value) !== value;
}

/**
 * Hide credentials in free text such as logs. Everything that reaches a model or the stored
 * history goes through here. It is best effort: it recognizes common shapes, not every secret.
 */
export function redactText(text: string): string {
  return text
    .replace(PRIVATE_KEY, REDACTED)
    .replace(PRIVATE_KEY_TAIL, REDACTED)
    .replace(CREDENTIAL_URL, (match, scheme: string, user: string, password: string) =>
      COMMAND_VALUE.test(password) ? match : `${scheme}${user}:${REDACTED}@`)
    .replace(BEARER, (_match, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(FLAG_SECRET, (match, lead: string, flag: string, separator: string, value: string) => {
      if (COMMAND_VALUE.test(value)) return match;
      const quote = value.startsWith("\"") || value.startsWith("'") ? value[0] : "";
      return `${lead}${flag}${separator}${quote}${REDACTED}${quote}`;
    })
    .replace(ASSIGNMENT, (match, name: string, separator: string, value: string) =>
      COMMAND_VALUE.test(value) ? match : `${name}${separator}${REDACTED}`)
    .replace(KNOWN_TOKEN, REDACTED);
}

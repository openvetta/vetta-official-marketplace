import type { DbEngine } from "./metric-types";

export const MAX_QUERY_TEMPLATE_LENGTH = 300;

export interface TemplatePrivacyOptions {
  /**
   * Only MySQL and MariaDB treat '#' as a comment. PostgreSQL uses #>, #>>,
   * #- operators, so '#' must stay untouched there.
   */
  engine?: DbEngine;
}

const ALLOWED_STARTER =
  /^(select|insert|update|delete|merge|replace|with|values|table)(?=\s|\(|$)/i;

/**
 * Our own collector queries and DBX client probes are not user workload and
 * must not show up in the slow-query list.
 */
const INTERNAL_QUERY_PATTERNS = [
  /pg_stat_activity/i,
  /pg_stat_database/i,
  /pg_stat_statements/i,
  /pg_extension/i,
  /performance_schema\./i,
  /information_schema\.(?:processlist|innodb_trx)/i,
  /^select\s+@@/i,
];

/**
 * Removes SQL comments while leaving quoted identifiers and string literals
 * intact, collapses whitespace, and truncates to 300 characters.
 */
export function stripSqlComments(
  sql: string,
  options: TemplatePrivacyOptions = {},
): string {
  const hashComments = options.engine === "mysql" || options.engine === "mariadb";
  let output = "";
  let index = 0;
  let quote: string | null = null;
  while (index < sql.length) {
    const char = sql[index];
    if (quote !== null) {
      output += char;
      if (char === "\\" && quote !== "`" && index + 1 < sql.length) {
        output += sql[index + 1];
        index += 2;
        continue;
      }
      if (char === quote) {
        if (sql[index + 1] === quote) {
          output += sql[index + 1];
          index += 2;
          continue;
        }
        quote = null;
      }
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      output += char;
      index += 1;
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }
      output += " ";
      continue;
    }
    if (char === "/" && sql[index + 1] === "*") {
      index += 2;
      while (
        index < sql.length &&
        !(sql[index] === "*" && sql[index + 1] === "/")
      ) {
        index += 1;
      }
      index += 2;
      output += " ";
      continue;
    }
    if (char === "#" && hashComments) {
      while (index < sql.length && sql[index] !== "\n") {
        index += 1;
      }
      output += " ";
      continue;
    }
    output += char;
    index += 1;
  }
  return output.replace(/\s+/g, " ").trim();
}

/**
 * Accepts only normalized DML-style templates. Utility statements are
 * rejected because pg_stat_statements does not normalize them (literals such
 * as passwords or file paths can remain verbatim). Comments are stripped and
 * the result is truncated to 300 characters.
 */
export function sanitizeSlowQueryTemplate(
  raw: string | null | undefined,
  options: TemplatePrivacyOptions = {},
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const cleaned = stripSqlComments(raw, options);
  if (cleaned === "") {
    return null;
  }
  if (!ALLOWED_STARTER.test(cleaned)) {
    return null;
  }
  if (INTERNAL_QUERY_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return null;
  }
  const characters = Array.from(cleaned);
  if (characters.length <= MAX_QUERY_TEMPLATE_LENGTH) {
    return cleaned;
  }
  return characters.slice(0, MAX_QUERY_TEMPLATE_LENGTH).join("");
}

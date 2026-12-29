export type SqlTokenType = "space" | "comment" | "string" | "identifier" | "number" | "keyword" | "word" | "symbol";

export interface SqlToken {
  type: SqlTokenType;
  text: string;
}

/** Engines disagree on these, and guessing wrong can hide a statement inside a "string" or "comment". */
interface Dialect {
  backslashEscapes: boolean;
  hashComments: boolean;
  dashNeedsSpace: boolean;
}

const KEYWORDS = new Set(
  `ADD ALL ALTER ANALYZE AND ANY AS ASC BEGIN BETWEEN BY CASCADE CASE CAST CHECK COLUMN COMMIT CONFLICT CONSTRAINT CREATE CROSS
  CURRENT_DATE CURRENT_TIMESTAMP DATABASE DEFAULT DELETE DESC DESCRIBE DISTINCT DO DROP DUPLICATE ELSE END EXCEPT EXISTS EXPLAIN
  FALSE FETCH FILTER FOREIGN FROM FULL FUNCTION GRANT GROUP HAVING IF ILIKE IN INDEX INNER INSERT INTERSECT INTERVAL INTO IS JOIN
  KEY LATERAL LEFT LIKE LIMIT MERGE NOT NULL OFFSET ON OR ORDER OUTER OVER PARTITION PRIMARY PROCEDURE REFERENCES RENAME REPLACE
  RETURNING REVOKE RIGHT ROLLBACK SCHEMA SELECT SET SHOW START TABLE THEN TO TRANSACTION TRIGGER TRUE TRUNCATE UNION UNIQUE UPDATE
  USING VALUES VIEW WHEN WHERE WINDOW WITH`.split(/\s+/u),
);

export function tokenizeSql(
  sql: string,
  { backslashEscapes, hashComments, dashNeedsSpace }: Dialect = { backslashEscapes: false, hashComments: false, dashNeedsSpace: false },
): SqlToken[] {
  const tokens: SqlToken[] = [];
  let index = 0;
  const push = (type: SqlTokenType, end: number): void => {
    tokens.push({ type, text: sql.slice(index, end) });
    index = end;
  };
  const lineEnd = (): number => {
    const end = sql.indexOf("\n", index);
    return end < 0 ? sql.length : end;
  };
  const quotedEnd = (quote: string): number => {
    let end = index + 1;
    while (end < sql.length) {
      if (backslashEscapes && quote !== "`" && sql[end] === "\\") end += 2;
      else if (sql[end] !== quote) end += 1;
      else if (sql[end + 1] === quote) end += 2;
      else return end + 1;
    }
    return sql.length;
  };
  while (index < sql.length) {
    const rest = sql.slice(index, index + 80);
    const char = rest[0]!;
    const space = /^\s+/u.exec(rest)?.[0];
    const dollar = /^\$(?:[A-Za-z_]\w*)?\$/u.exec(rest)?.[0];
    const word = /^[\p{L}_][\p{L}\p{N}_$]*/u.exec(rest)?.[0];
    const number = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?/iu.exec(rest)?.[0];
    if (space) push("space", index + space.length);
    else if (rest.startsWith("--") && (!dashNeedsSpace || /^--(?:\s|$)/u.test(rest))) push("comment", lineEnd());
    else if (char === "#" && hashComments) push("comment", lineEnd());
    else if (rest.startsWith("/*")) {
      const end = sql.indexOf("*/", index + 2);
      push("comment", end < 0 ? sql.length : end + 2);
    } else if (char === "'") push("string", quotedEnd("'"));
    else if (char === '"' || char === "`") push("identifier", quotedEnd(char));
    else if (dollar) {
      const end = sql.indexOf(dollar, index + dollar.length);
      push("string", end < 0 ? sql.length : end + dollar.length);
    } else if (word) push(KEYWORDS.has(word.toUpperCase()) ? "keyword" : "word", index + word.length);
    else if (number) push("number", index + number.length);
    else push("symbol", index + 1);
  }
  return tokens;
}

/** Tokens for display, in the reading most likely for this engine. */
export function highlightSql(sql: string, dbType = ""): SqlToken[] {
  const mysql = /mysql|maria/iu.test(dbType);
  return tokenizeSql(sql, { backslashEscapes: mysql, hashComments: mysql, dashNeedsSpace: mysql });
}

export type SqlRisk = "drop" | "truncate" | "alter" | "create" | "privileges" | "no_where" | "other";

const RISK_BY_VERB: Record<string, SqlRisk> = {
  DROP: "drop",
  TRUNCATE: "truncate",
  ALTER: "alter",
  RENAME: "alter",
  CREATE: "create",
  GRANT: "privileges",
  REVOKE: "privileges",
};
const PLAIN_VERBS = new Set(["INSERT", "SELECT", "SHOW", "BEGIN", "START", "COMMIT", "ROLLBACK"]);

function statementRisk(tokens: readonly SqlToken[]): SqlRisk | null {
  // MySQL executes what is inside /*! ... */.
  if (tokens.some((token) => token.type === "comment" && token.text.startsWith("/*!"))) return "other";
  const code = tokens.filter((token) => token.type !== "space" && token.type !== "comment");
  if (code.length === 0) return null;
  const verb = code[0]!.text.toUpperCase();
  if (verb === "UPDATE" || verb === "DELETE") {
    let depth = 0;
    for (const token of code) {
      if (token.text === "(") depth += 1;
      else if (token.text === ")") depth -= 1;
      else if (depth === 0 && token.type === "keyword" && token.text.toUpperCase() === "WHERE") return null;
    }
    return "no_where";
  }
  if (verb === "SELECT" && code.some((token) => token.text.toUpperCase() === "INTO")) return "create";
  return RISK_BY_VERB[verb] ?? (PLAIN_VERBS.has(verb) ? null : "other");
}

const FLAGS = [false, true];
const ALL_DIALECTS: Dialect[] = FLAGS.flatMap((backslashEscapes) =>
  FLAGS.flatMap((hashComments) => FLAGS.map((dashNeedsSpace) => ({ backslashEscapes, hashComments, dashNeedsSpace }))),
);

/**
 * Finds SQL that must never run without asking. The text is read under every quoting and comment
 * rule engines use, and a risk under any of them counts, so a wrong guess can only ask too often.
 */
export function assessSql(sql: string): SqlRisk[] {
  const risks = new Set<SqlRisk>();
  for (const dialect of ALL_DIALECTS) {
    let statement: SqlToken[] = [];
    for (const token of [...tokenizeSql(sql, dialect), { type: "symbol", text: ";" } as const]) {
      if (token.type === "symbol" && token.text === ";") {
        const risk = statementRisk(statement);
        if (risk) risks.add(risk);
        statement = [];
      } else statement.push(token);
    }
  }
  return [...risks];
}

import type { ReactElement } from "react";
import { highlightSql, type SqlTokenType } from "../../domain/sql-text";

const TOKEN_CLASS: Partial<Record<SqlTokenType, string>> = {
  keyword: "text-violet-600 dark:text-violet-400",
  string: "text-emerald-600 dark:text-emerald-400",
  number: "text-amber-600 dark:text-amber-400",
  comment: "text-muted-foreground italic",
  identifier: "text-sky-600 dark:text-sky-400",
  symbol: "text-muted-foreground",
};

/** Colored SQL. The surrounding element decides font size and wrapping. */
export function SqlCode({ sql, dbType }: { sql: string; dbType: string }): ReactElement {
  return (
    <code className="font-mono">
      {highlightSql(sql, dbType).map((token, index) => (
        <span key={index} className={TOKEN_CLASS[token.type]}>{token.text}</span>
      ))}
    </code>
  );
}

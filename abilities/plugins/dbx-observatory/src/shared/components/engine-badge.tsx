import type { ReactElement } from "react";

const ENGINES: ReadonlyArray<[RegExp, string, string]> = [
  [/postgres|^pg$/iu, "PG", "text-sky-500 bg-sky-500/12"],
  [/maria/iu, "MA", "text-teal-500 bg-teal-500/12"],
  [/mysql/iu, "MY", "text-amber-500 bg-amber-500/12"],
  [/sqlite/iu, "SL", "text-cyan-500 bg-cyan-500/12"],
  [/redis/iu, "RD", "text-red-500 bg-red-500/12"],
  [/mongo/iu, "MG", "text-emerald-500 bg-emerald-500/12"],
];

/** Two-letter engine mark, so connections are told apart at a glance. */
export function EngineBadge({ type }: { type: string }): ReactElement {
  const [, mark, tone] = ENGINES.find(([pattern]) => pattern.test(type)) ?? [
    null,
    type.slice(0, 2).toUpperCase() || "DB",
    "text-muted-foreground bg-foreground/[0.07]",
  ];
  return (
    <span title={type} className={`grid size-6 shrink-0 place-items-center rounded-md font-mono text-[10px] font-semibold ${tone}`}>
      {mark}
    </span>
  );
}

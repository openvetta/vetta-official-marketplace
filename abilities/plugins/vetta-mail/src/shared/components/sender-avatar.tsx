import type { ReactElement } from "react";

const TONES = [
  "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-600 dark:text-rose-300",
  "bg-violet-500/15 text-violet-600 dark:text-violet-300",
  "bg-orange-500/15 text-orange-600 dark:text-orange-300",
  "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
] as const;

/** First letter of the sender on a colour that stays the same for the same address. */
export function SenderAvatar({ name, address, large = false }: { name: string; address: string; large?: boolean }): ReactElement {
  const seed = [...address.toLowerCase()].reduce((sum, character) => Math.imul(sum ^ character.codePointAt(0)!, 16777619) >>> 0, 2166136261);
  const initial = [...name.replace(/^[^\p{L}\p{N}]+/u, "")][0]?.toUpperCase() ?? "@";
  return (
    <span aria-hidden="true" className={`flex shrink-0 select-none items-center justify-center rounded-full font-medium ${large ? "size-9 text-[14px]" : "size-7 text-[12px]"} ${TONES[seed % TONES.length]}`}>
      {initial}
    </span>
  );
}

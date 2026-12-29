import { useSyncExternalStore } from "react";
import en from "../../locales/en.json";
import zh from "../../locales/zh.json";

export type LocaleCode = "en" | "zh";
export const CATALOGS: Record<LocaleCode, Record<string, string>> = { en, zh };

let currentLocale: LocaleCode = "en";
const listeners = new Set<() => void>();

export function setTestLocale(locale: LocaleCode): void {
  if (currentLocale === locale) return;
  currentLocale = locale;
  for (const listener of [...listeners]) listener();
}

export function translate(
  locale: LocaleCode,
  key: string,
  params: Record<string, string | number> = {},
): string {
  const template = CATALOGS[locale][key] ?? key;
  return template.replace(/\{\{(\w+)\}\}/gu, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): LocaleCode {
  return currentLocale;
}

export function useTestTranslation(): {
  locale: LocaleCode;
  t: (key: string, params?: Record<string, string | number>) => string;
} {
  const locale = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    locale,
    t: (key, params) => translate(locale, key, params),
  };
}

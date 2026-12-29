import {
  CAPABILITY_LIMITATION_CODES,
  type CapabilityLimitationCode,
} from "../../../service/src/contract";
import type { Translator } from "./translator";

const KNOWN_CODES = new Set<string>(CAPABILITY_LIMITATION_CODES);

/** Maps every limitation code to plain-language copy: what it is, what it affects and what to do. */
export function limitationCopy(
  code: CapabilityLimitationCode | string,
  t: Translator,
): { title: string; impact: string; advice: string } {
  const safeCode = KNOWN_CODES.has(code) ? code : "unknown";
  const prefix = `limitation.${safeCode}`;
  return {
    title: t(`${prefix}.title`),
    impact: t(`${prefix}.impact`),
    advice: t(`${prefix}.advice`),
  };
}

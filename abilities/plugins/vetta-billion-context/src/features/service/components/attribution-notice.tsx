import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import { KERNEL_URL, PROJECT_URL } from "../../../constants";

/**
 * Billion Context is MIT licensed with an attribution term: a product surface that
 * uses it must say so and link to it. This notice is that statement.
 */
export function AttributionNotice({ onOpen }: { onOpen: (url: string) => void }): ReactElement {
  const { t } = useTranslation();
  const link = "text-primary underline-offset-2 hover:underline";
  return (
    <p className="text-[11px] leading-relaxed text-muted-foreground">
      {t("attribution.prefix")}{" "}
      <a className={link} href={PROJECT_URL} onClick={(event) => { event.preventDefault(); onOpen(PROJECT_URL); }}>billion-context</a>
      {" "}{t("attribution.and")}{" "}
      <a className={link} href={KERNEL_URL} onClick={(event) => { event.preventDefault(); onOpen(KERNEL_URL); }}>acp-kernel</a>
      {t("attribution.suffix")}
    </p>
  );
}

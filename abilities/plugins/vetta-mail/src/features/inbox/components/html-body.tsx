import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import { buildMailDocument } from "../../../domain/mail-document";
import { useMailFrame } from "../hooks/use-mail-frame";

/**
 * A mail in its own layout. `allow-same-origin` is there to measure the frame from outside; it is
 * safe only because `allow-scripts` is not. Never add that one.
 */
export function HtmlBody({ html, title, onOpenLink }: { html: string; title: string; onOpenLink: (url: string) => void }): ReactElement {
  const { t } = useTranslation();
  const [remoteImages, setRemoteImages] = useState(false);
  const { source, blockedImages, plain } = useMemo(() => buildMailDocument(html, remoteImages), [html, remoteImages]);
  const { frame, height, onLoad } = useMailFrame(onOpenLink);
  return (
    <>
      {blockedImages ? (
        <div className="mb-5 flex items-center gap-3 rounded-xl bg-foreground/[0.04] py-2 pl-4 pr-2 text-[12px] text-muted-foreground">
          <span aria-hidden="true" className="icon-[solar--gallery-remove-linear] size-4 shrink-0" />
          <span className="min-w-0 flex-1">{t("mail.imagesBlocked")}</span>
          <Button variant="ghost" size="sm" onClick={() => setRemoteImages(true)}>{t("mail.showImages")}</Button>
        </div>
      ) : null}
      <div className={plain ? "text-foreground/90" : "overflow-hidden rounded-2xl bg-white"}>
        <iframe
          ref={frame}
          title={title}
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          srcDoc={source}
          onLoad={onLoad}
          className="block w-full border-0"
          style={{ height: height ?? 0, colorScheme: "light" }}
        />
      </div>
    </>
  );
}

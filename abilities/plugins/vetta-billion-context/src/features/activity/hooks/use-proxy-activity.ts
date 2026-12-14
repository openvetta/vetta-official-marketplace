import { useEffect, useState } from "react";
import type { BillionContext } from "../../../billion-context";
import type { ProxyActivity } from "../../../domain/proxy-activity";
import { toDisplayErrorMessage } from "../../../error-message";

const ACTIVITY_REFRESH_MS = 5_000;

/**
 * What the proxy has done, re-read on an interval while it runs and this page is
 * on screen. The page unmounts when the user leaves it; a hidden window is
 * skipped and read again the moment it comes back.
 */
export function useProxyActivity(billionContext: BillionContext, serviceReady: boolean) {
  const [activity, setActivity] = useState<ProxyActivity>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!serviceReady) {
      setActivity(undefined);
      setError(undefined);
      return undefined;
    }
    let active = true;
    let failing = false;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      billionContext.readActivity().then(
        (next) => {
          if (!active) return;
          failing = false;
          setActivity(next);
          setError(undefined);
        },
        (reason: unknown) => {
          if (!active) return;
          // One toast per outage; the inline message stays until a read succeeds.
          if (!failing) billionContext.reportError("error.activity", reason);
          failing = true;
          setError(toDisplayErrorMessage(reason));
        }
      );
    };
    read();
    const timer = setInterval(read, ACTIVITY_REFRESH_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [billionContext, serviceReady]);

  return { activity, error };
}

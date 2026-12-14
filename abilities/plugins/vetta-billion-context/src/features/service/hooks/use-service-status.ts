import type { PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { useCallback, useEffect, useState } from "react";
import type { BillionContext } from "../../../billion-context";
import { toDisplayErrorMessage } from "../../../error-message";

const STATUS_POLL_MS = 1_500;

/** The service's live status, and a runner for the actions that change it. */
export function useServiceStatus(billionContext: BillionContext) {
  const [status, setStatus] = useState<PluginServiceStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    const read = () => {
      billionContext.getServiceStatus().then((next) => { if (active) setStatus(next); }).catch(() => undefined);
    };
    read();
    const subscription = billionContext.onServiceStatus((next) => { if (active) setStatus(next); });
    const timer = setInterval(read, STATUS_POLL_MS);
    return () => { active = false; clearInterval(timer); subscription.dispose(); };
  }, [billionContext]);

  const run = useCallback(async (failureKey: string, task: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await task();
      setStatus(await billionContext.getServiceStatus());
    } catch (reason: unknown) {
      billionContext.reportError(failureKey, reason);
      setError(toDisplayErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }, [billionContext]);

  return { status, busy, error, run };
}

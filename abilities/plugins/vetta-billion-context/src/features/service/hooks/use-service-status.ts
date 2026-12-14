import type { PluginServiceStatus } from "@vetta-org/plugin-sdk";
import { useCallback, useEffect, useState } from "react";
import type { BillionContext } from "../../../billion-context";
import { toDisplayErrorMessage } from "../../../error-message";

const STATUS_POLL_MS = 1_500;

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

  const run = useCallback(async (failureKey: string, task: () => Promise<void>): Promise<string | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      await task();
      setStatus(await billionContext.getServiceStatus());
      return undefined;
    } catch (reason: unknown) {
      const details = toDisplayErrorMessage(reason);
      billionContext.reportError(failureKey, reason);
      setError(details);
      return details;
    } finally {
      setBusy(false);
    }
  }, [billionContext]);

  return { status, busy, error, run, clearError: () => setError(undefined) };
}

import { useCallback, useEffect, useState } from "react";
import type { BillionContext } from "../../../billion-context";
import { toDisplayErrorMessage } from "../../../error-message";

/**
 * The providers Vetta can route and their switches. Vetta owns both, so the
 * list shown is always what Vetta last reported, never what a click hoped for.
 */
export function useGatewayProviders(billionContext: BillionContext) {
  const [providers, setProviders] = useState(billionContext.providers);
  const [loadError, setLoadError] = useState<string>();
  const [switchError, setSwitchError] = useState<string>();
  const [switching, setSwitching] = useState<{ providerId: string; enabled: boolean }>();

  useEffect(() => {
    let active = true;
    const subscription = billionContext.onProvidersChange(() => { if (active) setProviders(billionContext.providers); });
    billionContext.refreshProviders().then(
      (next) => { if (active) { setProviders(next); setLoadError(undefined); } },
      (reason: unknown) => {
        if (!active) return;
        billionContext.reportError("error.providers", reason);
        setLoadError(toDisplayErrorMessage(reason));
      }
    );
    return () => { active = false; subscription.dispose(); };
  }, [billionContext]);

  const setEnabled = useCallback(async (providerId: string, enabled: boolean): Promise<void> => {
    setSwitching({ providerId, enabled });
    setSwitchError(undefined);
    try {
      await billionContext.setProviderEnabled(providerId, enabled);
    } catch (reason: unknown) {
      billionContext.reportError(enabled ? "error.switchOn" : "error.switchOff", reason);
      setSwitchError(toDisplayErrorMessage(reason));
    } finally {
      setSwitching(undefined);
    }
  }, [billionContext]);

  return { providers, loadError, switchError, switching, setEnabled };
}

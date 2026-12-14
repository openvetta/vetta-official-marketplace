import { useCallback, useEffect, useState } from "react";
import type { BillionContext } from "../../../billion-context";
import type { Upstream } from "../../../domain/upstream";

/** The saved upstreams, reloaded whenever the published set changes. */
export function useUpstreams(billionContext: BillionContext) {
  const [upstreams, setUpstreams] = useState<Upstream[]>();
  const [publishedCount, setPublishedCount] = useState<number | undefined>(billionContext.publishedCount);

  const reload = useCallback(async () => {
    setUpstreams(await billionContext.listUpstreams());
    setPublishedCount(billionContext.publishedCount);
  }, [billionContext]);

  useEffect(() => {
    let active = true;
    const load = () => { void reload().catch((reason: unknown) => { if (active) billionContext.reportError("error.load", reason); }); };
    load();
    const subscription = billionContext.onChange(load);
    return () => { active = false; subscription.dispose(); };
  }, [billionContext, reload]);

  return { upstreams, publishedCount, reload };
}

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  SeriesQuery,
  SeriesResponse,
  ServiceFailure,
} from "../../../../service/src/contract";
import type { ObservatoryApi } from "../../../domain/observatory-client";
import { toServiceFailure } from "../../../shared/state/service-failure";

export interface SeriesState {
  data: SeriesResponse | null;
  loading: boolean;
  error: ServiceFailure | null;
}

/** Loads one metric series and drops responses that belong to an older query. */
export function useSeries(
  api: ObservatoryApi,
  query: Omit<SeriesQuery, "stepSec"> | null,
): SeriesState {
  const [state, setState] = useState<SeriesState>({ data: null, loading: false, error: null });
  const seqRef = useRef(0);

  const connectionId = query?.connectionId ?? null;
  const metric = query?.metric ?? null;
  const from = query?.from ?? 0;
  const to = query?.to ?? 0;

  useEffect(() => {
    const current = ++seqRef.current;
    if (!connectionId || !metric) {
      setState({ data: null, loading: false, error: null });
      return () => {
        if (seqRef.current === current) seqRef.current += 1;
      };
    }
    setState({ data: null, loading: true, error: null });
    void api
      .series({ connectionId, metric, from, to })
      .then((data) => {
        if (seqRef.current !== current) return;
        setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (seqRef.current !== current) return;
        setState({ data: null, loading: false, error: toServiceFailure(error) });
      });
    return () => {
      if (seqRef.current === current) seqRef.current += 1;
    };
  }, [api, connectionId, metric, from, to]);

  return state;
}

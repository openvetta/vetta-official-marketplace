import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BlockingResponse,
  CapacityResponse,
  ConnectionSummary,
  ServiceFailure,
  SlowQueriesResponse,
} from "../../../../service/src/contract";
import type { ObservatoryApi } from "../../../domain/observatory-client";
import { toServiceFailure } from "../../../shared/state/service-failure";

export interface ConnectionDetailsState {
  slowQueries: SlowQueriesResponse | null;
  slowQueriesLoading: boolean;
  slowQueriesError: ServiceFailure | null;
  blocking: BlockingResponse | null;
  blockingLoading: boolean;
  blockingError: ServiceFailure | null;
  capacity: CapacityResponse | null;
  capacityLoading: boolean;
  capacityError: ServiceFailure | null;
  selectedDatabase: string | null;
  tableCapacity: CapacityResponse | null;
  tablesLoading: boolean;
  tablesError: ServiceFailure | null;
  selectDatabase: (database: string) => void;
}

/**
 * Loads slow queries, blocking chains and base capacity for the selected connection.
 * PostgreSQL tables are only fetched after the user picks a database.
 */
export function useConnectionDetails(
  api: ObservatoryApi,
  connection: ConnectionSummary | null,
  enabled: boolean,
): ConnectionDetailsState {
  const [slowQueries, setSlowQueries] = useState<SlowQueriesResponse | null>(null);
  const [slowQueriesLoading, setSlowQueriesLoading] = useState(false);
  const [slowQueriesError, setSlowQueriesError] = useState<ServiceFailure | null>(null);
  const [blocking, setBlocking] = useState<BlockingResponse | null>(null);
  const [blockingLoading, setBlockingLoading] = useState(false);
  const [blockingError, setBlockingError] = useState<ServiceFailure | null>(null);
  const [capacity, setCapacity] = useState<CapacityResponse | null>(null);
  const [capacityLoading, setCapacityLoading] = useState(false);
  const [capacityError, setCapacityError] = useState<ServiceFailure | null>(null);
  const [selectedDatabase, setSelectedDatabase] = useState<string | null>(null);
  const [tableCapacity, setTableCapacity] = useState<CapacityResponse | null>(null);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tablesError, setTablesError] = useState<ServiceFailure | null>(null);

  const connectionSeq = useRef(0);
  const databaseSeq = useRef(0);

  const connectionId = connection?.supported && enabled ? connection.id : null;

  useEffect(() => {
    const current = ++connectionSeq.current;
    databaseSeq.current += 1;
    setSlowQueries(null);
    setSlowQueriesError(null);
    setBlocking(null);
    setBlockingError(null);
    setCapacity(null);
    setCapacityError(null);
    setSelectedDatabase(null);
    setTableCapacity(null);
    setTablesError(null);
    setTablesLoading(false);

    if (!connectionId) {
      setSlowQueriesLoading(false);
      setBlockingLoading(false);
      setCapacityLoading(false);
      return;
    }

    setSlowQueriesLoading(true);
    setBlockingLoading(true);
    setCapacityLoading(true);

    void api
      .slowQueries(connectionId)
      .then((result) => {
        if (connectionSeq.current !== current) return;
        setSlowQueries(result);
      })
      .catch((error: unknown) => {
        if (connectionSeq.current !== current) return;
        setSlowQueriesError(toServiceFailure(error));
      })
      .finally(() => {
        if (connectionSeq.current === current) setSlowQueriesLoading(false);
      });

    void api
      .blocking(connectionId)
      .then((result) => {
        if (connectionSeq.current !== current) return;
        setBlocking(result);
      })
      .catch((error: unknown) => {
        if (connectionSeq.current !== current) return;
        setBlockingError(toServiceFailure(error));
      })
      .finally(() => {
        if (connectionSeq.current === current) setBlockingLoading(false);
      });

    void api
      .capacity({ connectionId })
      .then((result) => {
        if (connectionSeq.current !== current) return;
        setCapacity(result);
      })
      .catch((error: unknown) => {
        if (connectionSeq.current !== current) return;
        setCapacityError(toServiceFailure(error));
      })
      .finally(() => {
        if (connectionSeq.current === current) setCapacityLoading(false);
      });

    return () => {
      if (connectionSeq.current === current) connectionSeq.current += 1;
    };
  }, [api, connectionId]);

  const selectDatabase = useCallback(
    (database: string) => {
      if (!connectionId) return;
      const seq = ++databaseSeq.current;
      const generation = connectionSeq.current;
      setSelectedDatabase(database);
      setTableCapacity(null);
      setTablesError(null);
      setTablesLoading(true);
      void api
        .capacity({ connectionId, database })
        .then((result) => {
          if (databaseSeq.current !== seq || connectionSeq.current !== generation) return;
          setTableCapacity(result);
        })
        .catch((error: unknown) => {
          if (databaseSeq.current !== seq || connectionSeq.current !== generation) return;
          setTablesError(toServiceFailure(error));
        })
        .finally(() => {
          if (databaseSeq.current === seq && connectionSeq.current === generation) {
            setTablesLoading(false);
          }
        });
    },
    [api, connectionId],
  );

  return {
    slowQueries,
    slowQueriesLoading,
    slowQueriesError,
    blocking,
    blockingLoading,
    blockingError,
    capacity,
    capacityLoading,
    capacityError,
    selectedDatabase,
    tableCapacity,
    tablesLoading,
    tablesError,
    selectDatabase,
  };
}

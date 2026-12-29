import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ObservatorySettings,
  OverviewResponse,
  ServiceFailure,
  SettingsResponse,
  SettingsUpdate,
} from "../../../../service/src/contract";
import { DEFAULT_SETTINGS } from "../../../../service/src/contract";
import { toServiceFailure } from "../../../shared/state/service-failure";
import type { ObservatoryApi } from "../../../domain/observatory-client";

export const OVERVIEW_POLL_INTERVAL_MS = 30_000;

export type WorkbenchPhase = "starting" | "ready" | "startFailed";
export type ConnectionListState = "idle" | "reading" | "done" | "failed";

export interface UseObservatoryWorkbenchOptions {
  api: ObservatoryApi;
  start?: () => Promise<unknown>;
  onError?: (messageKey: string, error: unknown) => void;
}

export interface ObservatoryWorkbenchState {
  phase: WorkbenchPhase;
  overview: OverviewResponse | null;
  settings: SettingsResponse | null;
  loadError: ServiceFailure | null;
  settingsError: ServiceFailure | null;
  actionError: ServiceFailure | null;
  initialLoading: boolean;
  refreshingConnections: boolean;
  connectionListState: ConnectionListState;
  connectionListError: ServiceFailure | null;
  samplingNow: boolean;
  savingSettings: boolean;
  retryStart: () => void;
  refreshConnections: () => Promise<void>;
  sampleNow: () => Promise<void>;
  updateSettings: (update: SettingsUpdate) => Promise<SettingsResponse | null>;
  refreshOverview: () => Promise<void>;
}

function isVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

export function useObservatoryWorkbench({
  api,
  start,
  onError,
}: UseObservatoryWorkbenchOptions): ObservatoryWorkbenchState {
  const [phase, setPhase] = useState<WorkbenchPhase>(() => (start ? "starting" : "ready"));
  const [startAttempt, setStartAttempt] = useState(0);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loadError, setLoadError] = useState<ServiceFailure | null>(null);
  const [settingsError, setSettingsError] = useState<ServiceFailure | null>(null);
  const [actionError, setActionError] = useState<ServiceFailure | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshingConnections, setRefreshingConnections] = useState(false);
  const [connectionListState, setConnectionListState] = useState<ConnectionListState>("idle");
  const [connectionListError, setConnectionListError] = useState<ServiceFailure | null>(null);
  const [samplingNow, setSamplingNow] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const overviewSeq = useRef(0);
  const settingsSeq = useRef(0);
  const samplingGuard = useRef(false);
  const refreshingGuard = useRef(false);
  const autoReadAttempted = useRef(false);
  const mountedRef = useRef(true);
  const overviewRef = useRef<OverviewResponse | null>(null);
  overviewRef.current = overview;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchOverview = useCallback(
    async (silent = false): Promise<OverviewResponse | null> => {
      const seq = ++overviewSeq.current;
      try {
        const result = await api.overview();
        if (seq !== overviewSeq.current) return null;
        setOverview(result);
        setLoadError(null);
        return result;
      } catch (error) {
        if (seq !== overviewSeq.current) return null;
        if (!silent || !overviewRef.current) setLoadError(toServiceFailure(error));
        return null;
      }
    },
    [api],
  );

  const fetchSettings = useCallback(async (): Promise<SettingsResponse | null> => {
    const seq = ++settingsSeq.current;
    try {
      const result = await api.getSettings();
      if (seq !== settingsSeq.current) return null;
      setSettings(result);
      setSettingsError(null);
      return result;
    } catch (error) {
      if (seq !== settingsSeq.current) return null;
      setSettingsError(toServiceFailure(error));
      return null;
    }
  }, [api]);

  // Start the local service once per activation/retry.
  useEffect(() => {
    if (!start) return;
    let cancelled = false;
    setPhase("starting");
    void start()
      .then(() => {
        if (!cancelled) setPhase("ready");
      })
      .catch(() => {
        if (!cancelled) setPhase("startFailed");
      });
    return () => {
      cancelled = true;
    };
  }, [start, startAttempt]);

  // Load initial data once the service is ready.
  useEffect(() => {
    if (phase !== "ready") return;
    let cancelled = false;
    setInitialLoading(true);
    void Promise.allSettled([fetchOverview(), fetchSettings()]).finally(() => {
      if (!cancelled && mountedRef.current) setInitialLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [phase, startAttempt, fetchOverview, fetchSettings]);

  // Read the local overview every 30s while the page is visible; never query the databases here.
  useEffect(() => {
    if (phase !== "ready") return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const startTimer = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        if (isVisible()) void fetchOverview(true);
      }, OVERVIEW_POLL_INTERVAL_MS);
    };
    const stopTimer = () => {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    };
    const onVisibilityChange = () => {
      if (isVisible()) {
        void fetchOverview(true);
        startTimer();
      } else {
        stopTimer();
      }
    };
    if (isVisible()) startTimer();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [phase, fetchOverview]);

  const retryStart = useCallback(() => {
    if (start) {
      setStartAttempt((count) => count + 1);
      return;
    }
    void fetchOverview();
    void fetchSettings();
  }, [start, fetchOverview, fetchSettings]);

  const readConnections = useCallback(
    async (refresh: boolean): Promise<void> => {
      if (refreshingGuard.current) return;
      refreshingGuard.current = true;
      setRefreshingConnections(true);
      setConnectionListState("reading");
      setConnectionListError(null);
      if (refresh) setActionError(null);
      try {
        await api.connections(refresh);
        await fetchOverview();
        setConnectionListState("done");
      } catch (error) {
        const failure = toServiceFailure(error);
        setConnectionListError(failure);
        setConnectionListState("failed");
        if (refresh) {
          setActionError(failure);
          onError?.("errors.refreshFailed", error);
        }
      } finally {
        refreshingGuard.current = false;
        if (mountedRef.current) setRefreshingConnections(false);
      }
    },
    [api, fetchOverview, onError],
  );

  const refreshConnections = useCallback(() => readConnections(true), [readConnections]);

  // First open with an empty overview: ask the service for its DBX connection list once.
  // The service reports `not_started` until something calls dbx-mcp, and dbx-mcp only starts on
  // the first call, so waiting for `ready` here would never read anything. Any state except a
  // missing binary is worth exactly one automatic read; a false refresh only asks DBX when the
  // service has never read it, and a failure is left for the user to retry so we never hammer DBX.
  useEffect(() => {
    if (phase !== "ready" || !overview) return;
    if (overview.connections.length > 0) return;
    if (overview.dbxMcp.state === "missing") return;
    if (connectionListState !== "idle" || autoReadAttempted.current) return;
    autoReadAttempted.current = true;
    void readConnections(false);
  }, [phase, overview, connectionListState, readConnections]);

  const sampleNow = useCallback(async () => {
    if (samplingGuard.current) return;
    samplingGuard.current = true;
    setSamplingNow(true);
    setActionError(null);
    const seq = ++overviewSeq.current;
    try {
      const result = await api.sampleNow();
      if (seq === overviewSeq.current) {
        setOverview(result);
        setLoadError(null);
      }
    } catch (error) {
      if (seq === overviewSeq.current) setActionError(toServiceFailure(error));
      onError?.("errors.sampleFailed", error);
    } finally {
      samplingGuard.current = false;
      if (mountedRef.current) setSamplingNow(false);
    }
  }, [api, onError]);

  const updateSettings = useCallback(
    async (update: SettingsUpdate): Promise<SettingsResponse | null> => {
      const seq = ++settingsSeq.current;
      setSavingSettings(true);
      setActionError(null);
      try {
        const result = await api.updateSettings(update);
        if (seq === settingsSeq.current) {
          setSettings(result);
          setSettingsError(null);
        }
        await fetchOverview(true);
        return result;
      } catch (error) {
        if (seq === settingsSeq.current) setActionError(toServiceFailure(error));
        onError?.("settings.saveFailed", error);
        return null;
      } finally {
        if (seq === settingsSeq.current && mountedRef.current) setSavingSettings(false);
      }
    },
    [api, fetchOverview, onError],
  );

  return {
    phase,
    overview,
    settings,
    loadError,
    settingsError,
    actionError,
    initialLoading,
    refreshingConnections,
    connectionListState,
    connectionListError,
    samplingNow,
    savingSettings,
    retryStart,
    refreshConnections,
    sampleNow,
    updateSettings,
    refreshOverview: async () => {
      await fetchOverview();
    },
  };
}

/** Settings always exist for the UI; before the first response use defaults. */
export function settingsOf(settings: SettingsResponse | null): ObservatorySettings {
  return settings?.settings ?? DEFAULT_SETTINGS;
}

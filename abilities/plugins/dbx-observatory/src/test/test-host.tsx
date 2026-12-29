import { useSyncExternalStore, type ReactElement } from "react";
import type { PluginWorkspaceViewHeader } from "@vetta-org/plugin-sdk";
import { ObservatoryWorkspaceView } from "../features/workbench/components/observatory-workspace-view";
import type { ObservatoryApi } from "../domain/observatory-client";
import type { ObservatoryHost } from "../features/workbench/services/observatory-host";

export interface TestHost {
  host: ObservatoryHost;
  notifications: Array<{ message: string; error?: unknown }>;
  Header: () => ReactElement | null;
}

export function createTestHost(): TestHost {
  let header: PluginWorkspaceViewHeader | null = null;
  const listeners = new Set<() => void>();
  const notifications: Array<{ message: string; error?: unknown }> = [];
  const host: ObservatoryHost = {
    setHeader(next) {
      header = next;
      for (const listener of [...listeners]) listener();
    },
    notify(message, error) {
      notifications.push({ message, error });
    },
  };

  function Header(): ReactElement | null {
    const current = useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => header,
    );
    if (!current) return null;
    return (
      <header data-testid="host-header">
        {current.hideTitle ? null : <span>{current.title}</span>}
        <div>{current.left}</div>
        <div>{current.right}</div>
      </header>
    );
  }

  return { host, notifications, Header };
}

export function TestWorkspace({
  host,
  api,
  start,
  params,
}: {
  host: TestHost;
  api: ObservatoryApi;
  start?: () => Promise<unknown>;
  params?: Readonly<Record<string, string>>;
}): ReactElement {
  return (
    <>
      <host.Header />
      <ObservatoryWorkspaceView
        pluginId="dbx-observatory"
        viewId="observatory"
        params={params}
        api={api}
        start={start}
        host={host.host}
      />
    </>
  );
}

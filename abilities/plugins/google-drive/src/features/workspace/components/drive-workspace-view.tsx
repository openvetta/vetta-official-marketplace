import { useEffect, type ReactElement } from "react";
import type { DriveCenter } from "../../../domain/drive-center";
import { useDriveCenter } from "../../../shared/use-drive-center";
import { AccountMenu } from "../../connection/components/account-menu";
import { WelcomePanel } from "../../connection/components/welcome-panel";
import { FilesPanel } from "../../files/components/files-panel";

/** The plugin's one page. The account sits in Vetta's title bar. */
export function DriveWorkspaceView({ center }: { center: DriveCenter }): ReactElement | null {
  const { status, account } = useDriveCenter(center);
  const connected = status?.connected === true;

  useEffect(() => {
    center.setHeader(connected ? {
      right: (
        <div className="no-drag">
          <AccountMenu account={account} onDisconnect={() => { void center.disconnect().catch((error: unknown) => center.reportError("account.disconnectFailed", error)); }} />
        </div>
      )
    } : null);
  }, [center, connected, account]);
  useEffect(() => () => center.setHeader(null), [center]);

  if (!status) return null;
  return connected ? <FilesPanel center={center} /> : <WelcomePanel center={center} />;
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ConnectionState } from "../../../domain/workbench-store";
import { CommandLine } from "../../../shared/components/command-line";
import { Octicon } from "../../../shared/components/octicon";
import { StatusMessage } from "../../../shared/components/status-message";

/** Shown until the GitHub CLI is installed, logged in and allowed to run; the plugin never asks for a token. */
export function ConnectPanel({
    connection,
    checking,
    onRetry,
}: {
    connection: ConnectionState;
    checking: boolean;
    onRetry: () => void;
}): ReactElement {
    const { t } = useTranslation();
    const retry = (
        <Button variant="primary" onClick={onRetry} disabled={checking}>
            <Octicon name="sync" className={checking ? "animate-spin" : undefined} />
            {t("connect.retry")}
        </Button>
    );
    if (connection.kind === "command-disabled") {
        return (
            <div className="flex flex-1 items-center justify-center">
                <StatusMessage icon="no-entry" tone="info" title={t("connect.disabled.title")} actions={retry}>
                    {t("connect.disabled.body")}
                </StatusMessage>
            </div>
        );
    }
    const notInstalled = connection.kind === "not-installed";
    return (
        <div className="flex flex-1 items-center justify-center">
            <StatusMessage
                icon={notInstalled ? "plug" : "key"}
                tone="info"
                title={t(notInstalled ? "connect.install.title" : "connect.login.title")}
                actions={retry}
                footer={<p className="m-0 text-[11px] text-muted-foreground">{t("connect.privacy")}</p>}
            >
                <p className="m-0">{t(notInstalled ? "connect.install.body" : "connect.login.body")}</p>
                <div className="mt-3 flex flex-col gap-2 text-left">
                    {notInstalled ? <CommandLine command="brew install gh" /> : null}
                    <CommandLine command="gh auth login" />
                </div>
            </StatusMessage>
        </div>
    );
}

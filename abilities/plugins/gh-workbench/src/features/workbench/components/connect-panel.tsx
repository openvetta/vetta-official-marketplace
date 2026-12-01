import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import type { ConnectionState } from "../../../domain/workbench-store";
import { Octicon } from "../../../shared/components/octicon";

function CommandLine({ command }: { command: string }): ReactElement {
    return <code className="block rounded-lg bg-muted px-3 py-2 font-mono text-xs select-all">{command}</code>;
}

/** Shown until the GitHub CLI is installed and logged in; the plugin never asks for a token itself. */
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
    const notInstalled = connection.kind === "not-installed";
    if (connection.kind === "command-disabled") {
        return (
            <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-6 py-16 text-center">
                <Octicon name="stop" className="size-10 text-muted-foreground" />
                <div>
                    <h2 className="m-0 text-base font-semibold">{t("connect.disabled.title")}</h2>
                    <p className="m-0 mt-1.5 text-xs leading-relaxed text-muted-foreground">{t("connect.disabled.body")}</p>
                </div>
                <Button variant="primary" onClick={onRetry} disabled={checking}>
                    <Octicon name="sync" className={checking ? "animate-spin" : undefined} />
                    {t("connect.retry")}
                </Button>
            </div>
        );
    }
    return (
        <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-6 py-16 text-center">
            <Octicon name="github" className="size-10 text-foreground" />
            <div>
                <h2 className="m-0 text-base font-semibold">{t(notInstalled ? "connect.install.title" : "connect.login.title")}</h2>
                <p className="m-0 mt-1.5 text-xs leading-relaxed text-muted-foreground">{t(notInstalled ? "connect.install.body" : "connect.login.body")}</p>
            </div>
            <div className="flex w-full flex-col gap-2 text-left">
                {notInstalled ? <CommandLine command="brew install gh" /> : null}
                <CommandLine command="gh auth login" />
            </div>
            <p className="m-0 text-[11px] text-muted-foreground">{t("connect.privacy")}</p>
            <Button variant="primary" onClick={onRetry} disabled={checking}>
                <Octicon name="sync" className={checking ? "animate-spin" : undefined} />
                {t("connect.retry")}
            </Button>
        </div>
    );
}

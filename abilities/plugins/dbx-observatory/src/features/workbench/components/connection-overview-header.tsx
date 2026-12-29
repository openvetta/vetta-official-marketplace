import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type {
  ConnectionEnvironment,
  ConnectionSummary,
} from "../../../../service/src/contract";
import {
  connectionAddress,
  connectionGroup,
  connectionTypeLabel,
} from "../../../shared/formatters/connection-format";

interface ConnectionOverviewHeaderProps {
  connection: ConnectionSummary;
  environment: ConnectionEnvironment;
}

export function ConnectionOverviewHeader({
  connection,
  environment,
}: ConnectionOverviewHeaderProps): ReactElement {
  const { t } = useTranslation();
  const group = connectionGroup(connection);
  const details = [
    connectionAddress(connection),
    group,
    connection.serverVersion ? `v${connection.serverVersion}` : null,
  ].filter(Boolean);

  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="truncate text-[18px] font-semibold tracking-tight text-foreground">
            {connection.name}
          </h2>
          <span className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {connectionTypeLabel(connection)}
          </span>
          <span className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {t(`env.${environment}`)}
          </span>
        </div>
        <p className="text-[12px] text-muted-foreground">{details.join(" · ")}</p>
      </div>
    </header>
  );
}

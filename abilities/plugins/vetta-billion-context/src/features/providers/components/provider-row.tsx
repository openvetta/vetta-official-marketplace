import { useTranslation } from "@vetta-org/plugin-sdk";
import { type ReactElement } from "react";
import { providerRouting, type ProviderRouting } from "../../../domain/provider-routing";
import type { PluginGatewayProvider } from "../../../gateway-contract";
import { StatusDot, type StatusTone } from "../../../shared/components/status-dot";
import { Toggle } from "../../../shared/components/toggle";
import { countKey } from "../../../shared/formatters/count-key";

const TONE: Record<ProviderRouting, StatusTone> = { compressing: "good", direct: "warning", off: "idle" };

/** One provider: where its requests go right now, how many models it has, and its switch. */
export function ProviderRow({ provider, serviceReady, switchingTo, disabled, onChange }: {
  provider: PluginGatewayProvider;
  serviceReady: boolean;
  /** Set while this provider's switch is being changed, to the state it is heading for. */
  switchingTo: boolean | undefined;
  disabled: boolean;
  onChange: (enabled: boolean) => void;
}): ReactElement {
  const { t } = useTranslation();
  const routing = providerRouting(provider, serviceReady);
  const state = switchingTo === undefined
    ? t(`provider.state.${routing}`)
    : t(switchingTo ? "provider.state.turningOn" : "provider.state.turningOff");
  return (
    <li className="flex items-center gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{provider.displayName}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <StatusDot tone={TONE[routing]} working={switchingTo !== undefined} />
          <span>{state}</span>
          <span aria-hidden="true">·</span>
          <span>{t(countKey("provider.models", provider.models.length), { count: provider.models.length })}</span>
        </p>
      </div>
      <Toggle
        checked={provider.gateway !== undefined}
        disabled={disabled}
        label={t("provider.toggle", { name: provider.displayName })}
        onChange={onChange}
      />
    </li>
  );
}

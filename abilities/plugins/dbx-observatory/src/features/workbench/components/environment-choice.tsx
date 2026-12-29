import { useTranslation } from "@vetta-org/plugin-sdk";
import type { ReactElement } from "react";
import type { ConnectionEnvironment } from "../../../../service/src/contract";

interface EnvironmentChoiceProps {
  value: ConnectionEnvironment;
  disabled?: boolean;
  onChange: (environment: ConnectionEnvironment) => void;
}

/** Two clearly selected pills; host SegmentedControl's light-theme indicator is too faint here. */
export function EnvironmentChoice({
  value,
  disabled = false,
  onChange,
}: EnvironmentChoiceProps): ReactElement {
  const { t } = useTranslation();
  const options: Array<{ key: ConnectionEnvironment; label: string }> = [
    { key: "development", label: t("env.development") },
    { key: "production", label: t("env.production") },
  ];
  return (
    <div
      role="group"
      aria-label={t("rail.environment")}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-foreground/[0.05] p-0.5"
    >
      {options.map((option) => {
        const selected = option.key === value;
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange(option.key)}
            className={`h-6 rounded-full px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
              selected
                ? "bg-foreground/[0.14] text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

import { ButtonGroup, ButtonGroupItem, cn } from "@vetta-org/ui";
import type { ReactElement, ReactNode } from "react";

export interface SegmentOption<T extends string> {
    value: T;
    label: string;
    icon?: ReactNode;
    /** Shown after the label, e.g. a count. */
    hint?: string;
}

/** A single-choice pill switch built on the host's ButtonGroup. */
export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    label,
    className,
}: {
    options: readonly SegmentOption<T>[];
    value: T;
    onChange: (value: T) => void;
    label: string;
    className?: string;
}): ReactElement {
    return (
        <ButtonGroup variant="flat" aria-label={label} className={cn("max-w-full", className)}>
            {options.map((option) => (
                <ButtonGroupItem
                    key={option.value}
                    active={option.value === value}
                    aria-pressed={option.value === value}
                    icon={option.icon}
                    label={
                        <>
                            {option.label}
                            {option.hint ? <span className="ml-1 text-muted-foreground tabular-nums">{option.hint}</span> : null}
                        </>
                    }
                    onClick={() => onChange(option.value)}
                />
            ))}
        </ButtonGroup>
    );
}

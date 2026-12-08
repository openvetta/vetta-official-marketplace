import { Button } from "@vetta-org/ui";
import type { ReactElement } from "react";
import { SolarIcon, type SolarIconName } from "../../../shared/components/solar-icon";

/** Icon-only action under a reply; the label is its accessible name and hover hint. */
export function MessageActionButton({ icon, label, onClick }: { icon: SolarIconName; label: string; onClick: () => void }): ReactElement {
	return (
		<Button variant="ghost" size="icon-xs" aria-label={label} title={label} className="text-muted-foreground hover:bg-primary/10 hover:text-primary" onClick={onClick}>
			<SolarIcon name={icon} className="size-3.5" />
		</Button>
	);
}

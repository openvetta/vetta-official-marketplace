import type { JSX } from "react";

export function EmptySurface({ title, hint }: { title: string; hint: string }): JSX.Element {
	return (
		<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border p-10 text-center">
			<p className="text-sm font-medium text-foreground">{title}</p>
			<p className="max-w-md text-xs leading-relaxed text-muted-foreground">{hint}</p>
		</div>
	);
}

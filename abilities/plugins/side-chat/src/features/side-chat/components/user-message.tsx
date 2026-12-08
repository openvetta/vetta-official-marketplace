import type { ReactElement } from "react";

export function UserMessage({ text }: { text: string }): ReactElement {
	return (
		<div className="flex justify-end pl-10">
			<div className="max-w-full rounded-2xl rounded-br-md bg-primary px-3 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-primary-foreground selection:bg-primary-foreground/30">
				{text}
			</div>
		</div>
	);
}

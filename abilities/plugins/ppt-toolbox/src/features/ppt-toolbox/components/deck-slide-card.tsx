import type { PptSlide } from "../../../domain/deck";
import type { PptPalette } from "../../../domain/theme";
import { useTranslation } from "@vetta-org/plugin-sdk";
import type { JSX } from "react";
import { DeckSlideBody } from "./deck-slide-body";

const LAYOUT_LABEL_KEYS = {
	cover: "layout.cover",
	section: "layout.section",
	bullets: "layout.bullets",
	columns: "layout.columns",
	quote: "layout.quote",
	table: "layout.table",
	image: "layout.image",
	closing: "layout.closing",
	stats: "layout.stats",
	process: "layout.process",
	cards: "layout.cards",
	split: "layout.split",
	chart: "layout.chart",
	gallery: "layout.gallery",
} as const satisfies Record<PptSlide["layout"], string>;

/** 预览网格里的一张幻灯片卡片：版式标签、页码、正文与备注。 */
export function DeckSlideCard({
	slide,
	index,
	palette,
}: {
	slide: PptSlide;
	index: number;
	palette: PptPalette;
}): JSX.Element {
	const { t } = useTranslation();
	return (
		<article
			className="flex min-h-44 flex-col gap-2 overflow-hidden rounded-xl border border-border p-3 shadow-sm"
			style={{
				backgroundColor: `#${palette.background}`,
				color: `#${palette.ink}`,
			}}
		>
			<header className="flex items-center justify-between gap-2">
				<span
					className="rounded px-1.5 py-0.5 text-[10px] font-medium"
					style={{ backgroundColor: `#${palette.accentSoft}`, color: `#${palette.accent}` }}
				>
					{t(LAYOUT_LABEL_KEYS[slide.layout])}
				</span>
				<span className="text-[10px]" style={{ color: `#${palette.muted}` }}>
					{index + 1}
				</span>
			</header>
			<DeckSlideBody slide={slide} palette={palette} />
			{slide.notes ? (
				<p
					className="mt-auto border-t pt-1 text-[10px] leading-snug"
					style={{ borderColor: `#${palette.hairline}`, color: `#${palette.muted}` }}
				>
					{t("view.notesLine", { notes: slide.notes })}
				</p>
			) : null}
		</article>
	);
}

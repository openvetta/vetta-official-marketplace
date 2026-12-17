import type { PptDeck } from "../../../domain/deck";
import type { PptPalette } from "../../../domain/theme";
import type { JSX } from "react";
import { DeckSlideCard } from "./deck-slide-card";

/** 演示文稿的逐页预览网格；颜色取自 Deck 自己的 theme，不跟随宿主深浅模式。 */
export function DeckPreview({ deck, palette }: { deck: PptDeck; palette: PptPalette }): JSX.Element {
	return (
		<div className="grid gap-3 sm:grid-cols-2">
			{deck.slides.map((slide, index) => (
				<DeckSlideCard key={index} slide={slide} index={index} palette={palette} />
			))}
		</div>
	);
}

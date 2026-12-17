import type { PptDeckFileEntry, PptDeckSource } from "../../../domain/deck-store";
import { deckOutline } from "../../../domain/deck";
import type { PptThemeSpec } from "../../../domain/theme";
import { resolvePptPalette } from "../../../domain/theme";
import { useTranslation } from "@vetta-org/plugin-sdk";
import type { JSX } from "react";
import { DeckPreview } from "./deck-preview";

function themeLabel(
	t: ReturnType<typeof useTranslation>["t"],
	theme: PptThemeSpec | undefined,
): string {
	if (theme === undefined) return "ember";
	if (typeof theme === "string") return theme;
	return theme.base ? t("view.theme.custom", { base: theme.base }) : t("view.theme.customPlain");
}

/** 选中演示文稿的详情：标题、尺寸/主题/页数标签、大纲与逐页预览。 */
export function DeckDetail({
	source,
	file,
}: {
	source: PptDeckSource;
	file?: PptDeckFileEntry;
}): JSX.Element {
	const { t } = useTranslation();
	const palette = resolvePptPalette(source.deck.theme);
	const outline = deckOutline(source.deck);

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<h2 className="text-lg font-semibold text-foreground">{source.deck.title}</h2>
				<span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
					{source.deck.size ?? "16:9"}
				</span>
				<span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
					{themeLabel(t, source.deck.theme)}
				</span>
				<span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
					{t("view.slideCount", { count: String(source.deck.slides.length) })}
				</span>
				{source.kind === "imported" ? (
					<span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700">
						{t("view.textOnly")}
					</span>
				) : null}
			</div>
			{file ? <p className="truncate text-[11px] text-muted-foreground">{file.path}</p> : null}
			{source.warnings.length > 0 ? (
				<ul className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3 text-[11px] text-muted-foreground">
					{source.warnings.map((warning) => (
						<li key={warning}>{warning}</li>
					))}
				</ul>
			) : null}

			<details className="rounded-lg border border-border bg-card px-3 py-2">
				<summary className="cursor-pointer text-xs font-medium text-foreground">
					{t("view.outline")}
				</summary>
				<ol className="mt-2 flex flex-col gap-1 text-[11px] leading-relaxed text-muted-foreground">
					{outline.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ol>
			</details>

			<DeckPreview deck={source.deck} palette={palette} />
		</div>
	);
}

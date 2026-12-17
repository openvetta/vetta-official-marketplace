import type { PptBullet, PptSlide } from "../../../domain/deck";
import type { PptPalette } from "../../../domain/theme";
import type { JSX } from "react";

function bulletLine(bullet: PptBullet): { text: string; detail?: string; level: number } {
	if (typeof bullet === "string") return { text: bullet, level: 0 };
	return { text: bullet.text, detail: bullet.detail, level: bullet.level ?? 0 };
}

function Eyebrow({ text, palette }: { text?: string; palette: PptPalette }): JSX.Element | null {
	if (!text) return null;
	return (
		<p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: `#${palette.accent}` }}>
			{text}
		</p>
	);
}

function BulletList({ bullets, palette }: { bullets: PptBullet[]; palette: PptPalette }): JSX.Element {
	return (
		<ul className="flex flex-col gap-1 text-xs leading-snug">
			{bullets.map((bullet, index) => {
				const line = bulletLine(bullet);
				return (
					<li key={index} className={line.level === 1 ? "pl-3" : ""}>
						<span>
							{line.level === 0 ? "• " : "– "}
							{line.text}
						</span>
						{line.detail ? (
							<span className="ml-1 block text-[10px]" style={{ color: `#${palette.muted}` }}>
								{line.detail}
							</span>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}

function ImagePlaceholder({ label, palette }: { label: string; palette: PptPalette }): JSX.Element {
	return (
		<div
			className="flex min-h-16 items-center justify-center rounded-lg border border-dashed px-2 text-center text-[10px]"
			style={{ borderColor: `#${palette.hairline}`, color: `#${palette.muted}` }}
		>
			{label}
		</div>
	);
}

/** 单页的预览正文：只读 Deck，不解析 PPTX。 */
export function DeckSlideBody({ slide, palette }: { slide: PptSlide; palette: PptPalette }): JSX.Element {
	switch (slide.layout) {
		case "cover":
			return (
				<div className="flex flex-col gap-1 border-l-2 pl-3" style={{ borderColor: `#${palette.accent}` }}>
					<Eyebrow text={slide.eyebrow} palette={palette} />
					<h3 className="text-base font-semibold leading-snug">{slide.title}</h3>
					{slide.subtitle ? (
						<p className="text-xs" style={{ color: `#${palette.muted}` }}>{slide.subtitle}</p>
					) : null}
					{slide.meta ? (
						<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>{slide.meta}</p>
					) : null}
				</div>
			);
		case "closing":
			return (
				<div className="flex flex-col items-center gap-1 text-center">
					<h3 className="text-base font-semibold leading-snug">{slide.title}</h3>
					{slide.subtitle ? (
						<p className="text-xs" style={{ color: `#${palette.muted}` }}>{slide.subtitle}</p>
					) : null}
					{slide.meta ? (
						<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>{slide.meta}</p>
					) : null}
				</div>
			);
		case "section":
			return (
				<div className="flex flex-col gap-1 rounded-lg px-3 py-4" style={{ backgroundColor: `#${palette.accent}` }}>
					{slide.number ? (
						<p className="text-lg font-bold" style={{ color: `#${palette.surface}` }}>
							{slide.number}
						</p>
					) : null}
					<h3 className="text-base font-semibold" style={{ color: `#${palette.surface}` }}>
						{slide.title}
					</h3>
					{slide.subtitle ? (
						<p className="text-xs" style={{ color: `#${palette.surface}` }}>{slide.subtitle}</p>
					) : null}
				</div>
			);
		case "bullets":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					<h3 className="text-sm font-semibold leading-snug">{slide.title}</h3>
					<BulletList bullets={slide.bullets} palette={palette} />
				</div>
			);
		case "columns":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					<h3 className="text-sm font-semibold leading-snug">{slide.title}</h3>
					<div
						className="grid gap-2"
						style={{ gridTemplateColumns: `repeat(${slide.columns.length}, minmax(0, 1fr))` }}
					>
						{slide.columns.map((column, index) => (
							<div
								key={index}
								className="flex flex-col gap-1 rounded-md border p-2"
								style={{ borderColor: `#${palette.hairline}`, backgroundColor: `#${palette.surface}` }}
							>
								{column.heading ? (
									<p className="text-[11px] font-semibold" style={{ color: `#${palette.accent}` }}>
										{column.heading}
									</p>
								) : null}
								<BulletList bullets={column.bullets} palette={palette} />
							</div>
						))}
					</div>
				</div>
			);
		case "quote":
			return (
				<div className="flex flex-col gap-2 border-l-2 pl-3" style={{ borderColor: `#${palette.accent}` }}>
					<p className="text-sm italic leading-relaxed">“{slide.quote}”</p>
					{slide.attribution ? (
						<p className="text-[11px]" style={{ color: `#${palette.muted}` }}>{slide.attribution}</p>
					) : null}
				</div>
			);
		case "table":
			return (
				<div className="flex flex-col gap-1.5 overflow-hidden">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					<table className="w-full text-[10px]">
						<thead>
							<tr style={{ backgroundColor: `#${palette.accentSoft}` }}>
								{slide.columns.map((column, index) => (
									<th key={index} className="px-1.5 py-1 text-left font-semibold">{column}</th>
								))}
							</tr>
						</thead>
						<tbody>
							{slide.rows.slice(0, 5).map((row, rowIndex) => (
								<tr key={rowIndex} className="border-t" style={{ borderColor: `#${palette.hairline}` }}>
									{row.map((cell, cellIndex) => (
										<td key={cellIndex} className="px-1.5 py-1">{cell}</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
					{slide.rows.length > 5 ? (
						<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>
							+{slide.rows.length - 5}
						</p>
					) : null}
				</div>
			);
		case "image":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					<ImagePlaceholder label={slide.path} palette={palette} />
					{slide.caption ? (
						<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>{slide.caption}</p>
					) : null}
				</div>
			);
		case "stats":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					<div
						className="grid gap-2"
						style={{ gridTemplateColumns: `repeat(${slide.items.length}, minmax(0, 1fr))` }}
					>
						{slide.items.map((item, index) => (
							<div
								key={index}
								className="flex flex-col gap-0.5 rounded-md border-t-2 p-2"
								style={{ borderColor: `#${palette.accent}`, backgroundColor: `#${palette.surface}` }}
							>
								<p className="text-base font-bold leading-none" style={{ color: `#${palette.accent}` }}>
									{item.value}
								</p>
								<p className="text-[11px] font-semibold leading-snug">{item.label}</p>
								{item.detail ? (
									<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>{item.detail}</p>
								) : null}
							</div>
						))}
					</div>
				</div>
			);
		case "process":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					<div
						className="grid gap-1.5"
						style={{ gridTemplateColumns: `repeat(${slide.steps.length}, minmax(0, 1fr))` }}
					>
						{slide.steps.map((step, index) => (
							<div key={index} className="flex flex-col items-center gap-1 text-center">
								<span
									className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold"
									style={{ backgroundColor: `#${palette.accent}`, color: `#${palette.surface}` }}
								>
									{index + 1}
								</span>
								<p className="text-[11px] font-semibold leading-snug">{step.title}</p>
								{step.detail ? (
									<p className="text-[10px] leading-snug" style={{ color: `#${palette.muted}` }}>
										{step.detail}
									</p>
								) : null}
							</div>
						))}
					</div>
				</div>
			);
		case "cards":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					<div
						className="grid gap-2"
						style={{
							gridTemplateColumns: `repeat(${slide.items.length > 3 ? 2 : slide.items.length}, minmax(0, 1fr))`,
						}}
					>
						{slide.items.map((item, index) => (
							<div
								key={index}
								className="flex flex-col gap-0.5 rounded-md border border-l-2 p-2"
								style={{
									borderColor: `#${palette.hairline}`,
									borderLeftColor: `#${palette.accent}`,
									backgroundColor: `#${palette.surface}`,
								}}
							>
								{item.tag ? (
									<p className="text-[9px] font-semibold uppercase" style={{ color: `#${palette.accent}` }}>
										{item.tag}
									</p>
								) : null}
								<p className="text-[11px] font-semibold leading-snug">{item.title}</p>
								{item.body ? (
									<p className="text-[10px] leading-snug" style={{ color: `#${palette.muted}` }}>
										{item.body}
									</p>
								) : null}
							</div>
						))}
					</div>
				</div>
			);
		case "split":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					<h3 className="text-sm font-semibold leading-snug">{slide.title}</h3>
					<div className="grid grid-cols-2 gap-2">
						<div className={slide.side === "left" ? "order-1" : "order-2"}>
							<ImagePlaceholder label={slide.image} palette={palette} />
							{slide.caption ? (
								<p className="mt-1 text-[10px]" style={{ color: `#${palette.muted}` }}>{slide.caption}</p>
							) : null}
						</div>
						<div className={slide.side === "left" ? "order-2" : "order-1"}>
							<BulletList bullets={slide.bullets} palette={palette} />
						</div>
					</div>
				</div>
			);
		case "chart": {
			const series = slide.series[0];
			const max = series ? Math.max(...series.values.map((value) => Math.abs(value)), 1) : 1;
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					{slide.categories.map((category, index) => (
						<div key={index} className="flex items-center gap-2 text-[10px]">
							<span className="w-14 shrink-0 truncate" style={{ color: `#${palette.muted}` }}>
								{category}
							</span>
							<div className="h-2 flex-1 rounded-full" style={{ backgroundColor: `#${palette.accentSoft}` }}>
								<div
									className="h-2 rounded-full"
									style={{
										width: `${Math.round(((series?.values[index] ?? 0) / max) * 100)}%`,
										backgroundColor: `#${palette.accent}`,
									}}
								/>
							</div>
							<span className="w-10 shrink-0 text-right tabular-nums">
								{series?.values[index] ?? 0}
								{slide.unit ?? ""}
							</span>
						</div>
					))}
					{slide.series.length > 1 ? (
						<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>
							{slide.series.map((item) => item.name).join(" · ")}
						</p>
					) : null}
					{slide.caption ? (
						<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>{slide.caption}</p>
					) : null}
				</div>
			);
		}
		case "gallery":
			return (
				<div className="flex flex-col gap-1.5">
					<Eyebrow text={slide.eyebrow} palette={palette} />
					{slide.title ? <h3 className="text-sm font-semibold leading-snug">{slide.title}</h3> : null}
					<div
						className="grid gap-2"
						style={{ gridTemplateColumns: `repeat(${slide.images.length}, minmax(0, 1fr))` }}
					>
						{slide.images.map((image, index) => (
							<div key={index} className="flex flex-col gap-1">
								<ImagePlaceholder label={image.path} palette={palette} />
								{image.caption ? (
									<p className="text-[10px]" style={{ color: `#${palette.muted}` }}>{image.caption}</p>
								) : null}
							</div>
						))}
					</div>
				</div>
			);
	}
}

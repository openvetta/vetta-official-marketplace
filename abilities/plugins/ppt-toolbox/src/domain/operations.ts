/**
 * Deck 编辑操作。
 *
 * 刻意做成「一组可枚举的小操作」而不是「让模型重新写整份 Deck」：后者会让一次改标题
 * 顺手改掉其它页的措辞。每个操作都先校验下标再改，越界时直接报错，不做静默忽略。
 */
import type { PptDeck, PptSlide } from "./deck";
import type { PptThemeSpec } from "./theme";

export type PptEditOperation =
	| { op: "set-title"; title: string }
	| { op: "set-subtitle"; subtitle: string }
	| { op: "set-theme"; theme: PptThemeSpec }
	| { op: "set-size"; size: "16:9" | "4:3" }
	| { op: "replace-slide"; index: number; slide: PptSlide }
	| { op: "insert-slide"; index: number; slide: PptSlide }
	| { op: "append-slide"; slide: PptSlide }
	| { op: "delete-slide"; index: number }
	| { op: "move-slide"; from: number; to: number }
	| { op: "set-notes"; index: number; notes: string };

function requireIndex(deck: PptDeck, index: number, op: string): void {
	if (!Number.isInteger(index) || index < 0 || index >= deck.slides.length) {
		throw new Error(
			`${op}：页码 ${index} 超出范围，这份 Deck 共 ${deck.slides.length} 页（页码从 0 开始）`,
		);
	}
}

/** 逐个应用操作；不修改入参。 */
export function applyPptEdits(source: PptDeck, operations: readonly PptEditOperation[]): PptDeck {
	let deck: PptDeck = { ...source, slides: [...source.slides] };
	for (const [position, operation] of operations.entries()) {
		const where = `operations[${position}] ${operation.op}`;
		switch (operation.op) {
			case "set-title":
				deck = { ...deck, title: operation.title };
				break;
			case "set-subtitle":
				deck = { ...deck, subtitle: operation.subtitle };
				break;
			case "set-theme":
				deck = { ...deck, theme: operation.theme };
				break;
			case "set-size":
				deck = { ...deck, size: operation.size };
				break;
			case "replace-slide":
				requireIndex(deck, operation.index, where);
				deck.slides[operation.index] = operation.slide;
				break;
			case "insert-slide":
				if (!Number.isInteger(operation.index) || operation.index < 0 || operation.index > deck.slides.length) {
					throw new Error(`${where}：插入位置 ${operation.index} 超出范围 0..${deck.slides.length}`);
				}
				deck.slides.splice(operation.index, 0, operation.slide);
				break;
			case "append-slide":
				deck.slides.push(operation.slide);
				break;
			case "delete-slide":
				requireIndex(deck, operation.index, where);
				deck.slides.splice(operation.index, 1);
				break;
			case "move-slide": {
				requireIndex(deck, operation.from, where);
				if (!Number.isInteger(operation.to) || operation.to < 0 || operation.to >= deck.slides.length) {
					throw new Error(`${where}：目标位置 ${operation.to} 超出范围 0..${deck.slides.length - 1}`);
				}
				const [moved] = deck.slides.splice(operation.from, 1);
				if (moved) deck.slides.splice(operation.to, 0, moved);
				break;
			}
			case "set-notes":
				requireIndex(deck, operation.index, where);
				deck.slides[operation.index] = { ...deck.slides[operation.index], notes: operation.notes };
				break;
		}
	}
	if (deck.slides.length === 0) {
		throw new Error("操作后演示文稿没有剩余页面；至少保留一页");
	}
	return deck;
}

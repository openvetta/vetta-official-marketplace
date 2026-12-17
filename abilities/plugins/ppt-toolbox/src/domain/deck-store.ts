/**
 * Deck 与宿主的文件系统之间的唯一接缝。
 *
 * 工具、视图都走这里，避免「工具里按 cwd 解析、视图里按项目根解析」这类分叉；
 * 也把「缺 sidecar 时能不能重排」的决策收在一个地方。
 */
import type { PluginFsApi } from "@vetta-org/plugin-sdk";
import { compilePptDeck, type PptEmbeddedImage } from "./compile";
import type { PptDeck } from "./deck";
import { deckOutline, validatePptDeck } from "./deck";
import {
	base64ToBytes,
	bytesToBase64,
	deckSidecarPath,
	directoryOf,
	fileNameOf,
	pptxPathFor,
	resolvePptPath,
} from "./files";
import { importPptx } from "./import";

export type PptDeckSourceKind = "sidecar" | "imported";

export interface PptDeckSource {
	deck: PptDeck;
	kind: PptDeckSourceKind;
	pptxPath: string;
	specPath: string;
	warnings: string[];
	outline: string[];
}

export interface PptWriteResult {
	pptxPath: string;
	specPath: string;
	bytes: number;
	slides: number;
	warnings: string[];
}

export interface PptDeckFileEntry {
	path: string;
	name: string;
	specPath: string;
	hasSpec: boolean;
}

function parseSpec(text: string, specPath: string): PptDeck {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new Error(
			`${fileNameOf(specPath)} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const validation = validatePptDeck(parsed);
	if (!validation.ok) {
		const detail = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join("；");
		throw new Error(`${fileNameOf(specPath)} 不符合 Deck 标准：${detail}`);
	}
	return validation.deck;
}

/** 读取一份演示文稿：优先 sidecar（完整），否则做文本层导入。 */
export async function readPptDeck(
	fs: PluginFsApi,
	input: { path: string; cwd: string },
): Promise<PptDeckSource> {
	const pptxPath = pptxPathFor(resolvePptPath(input.cwd, input.path));
	const specPath = deckSidecarPath(pptxPath);
	const spec = await fs.stat(specPath);
	if (spec) {
		const text = await fs.readFile(specPath);
		const deck = parseSpec(text.content, specPath);
		return {
			deck,
			kind: "sidecar",
			pptxPath,
			specPath,
			warnings: [],
			outline: deckOutline(deck),
		};
	}
	const pptx = await fs.stat(pptxPath);
	if (!pptx) {
		throw new Error(`找不到 ${fileNameOf(pptxPath)} 或 ${fileNameOf(specPath)}`);
	}
	const binary = await fs.readBinaryFile(pptxPath);
	const imported = importPptx(base64ToBytes(binary.data));
	const validation = validatePptDeck(imported.deck);
	if (!validation.ok) {
		const detail = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join("；");
		throw new Error(`导入结果无法满足 Deck 标准：${detail}`);
	}
	return {
		deck: validation.deck,
		kind: "imported",
		pptxPath,
		specPath,
		warnings: imported.warnings,
		outline: deckOutline(validation.deck),
	};
}

/** 一页里所有引用本地图片的路径；去重后按出现顺序返回。 */
function imagePathsOf(deck: PptDeck): string[] {
	const paths = new Set<string>();
	for (const slide of deck.slides) {
		if (slide.layout === "image") paths.add(slide.path);
		else if (slide.layout === "split") paths.add(slide.image);
		else if (slide.layout === "gallery") {
			for (const image of slide.images) paths.add(image.path);
		}
	}
	return [...paths];
}

async function readImages(
	fs: PluginFsApi,
	deck: PptDeck,
	cwd: string,
	pptxPath: string,
): Promise<Map<string, PptEmbeddedImage>> {
	const images = new Map<string, PptEmbeddedImage>();
	const deckDir = directoryOf(pptxPath);
	for (const imagePath of imagePathsOf(deck)) {
		const candidates = [resolvePptPath(cwd, imagePath)];
		if (deckDir) candidates.push(resolvePptPath(deckDir, imagePath));
		for (const candidate of candidates) {
			try {
				const binary = await fs.readBinaryFile(candidate);
				images.set(imagePath, { data: binary.data, mimeType: binary.mimeType });
				break;
			} catch {
				// 下一个候选路径；最终仍找不到时由编译器按缺图处理。
			}
		}
	}
	return images;
}

/** 写出一对交付物：`.pptx` + `.deck.json`。 */
export async function writePptDeck(
	fs: PluginFsApi,
	input: { pptxPath: string; deck: PptDeck; cwd: string },
): Promise<PptWriteResult> {
	const validation = validatePptDeck(input.deck);
	if (!validation.ok) {
		const detail = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join("；");
		throw new Error(`Deck 不符合标准：${detail}`);
	}
	const deck = validation.deck;
	const specPath = deckSidecarPath(input.pptxPath);
	const warnings: string[] = [];
	const images = await readImages(fs, deck, input.cwd, input.pptxPath);
	const compiled = await compilePptDeck(deck, { images });
	// 先写源文件再写 PPTX：后一步失败时，下一次编辑会用新的源文件重新编译，状态能自愈；
	// 反过来则会出现「PPTX 已更新、源文件还是旧的」，后续编辑会把这次改动悄悄抹掉。
	await fs.writeFile(specPath, `${JSON.stringify(deck, null, 2)}\n`, "utf8");
	await fs.writeFile(input.pptxPath, bytesToBase64(compiled.bytes), "base64");
	return {
		pptxPath: input.pptxPath,
		specPath,
		bytes: compiled.bytes.byteLength,
		slides: deck.slides.length,
		warnings: [...warnings, ...compiled.warnings],
	};
}

/** 项目里可被工具箱打开的演示文稿。 */
export async function listPptDeckFiles(fs: PluginFsApi, root: string): Promise<PptDeckFileEntry[]> {
	const files = await fs.listFilesRecursive(root);
	const specNames = new Set(
		files.filter((file) => file.relPath.toLowerCase().endsWith(".deck.json")).map((file) => file.relPath),
	);
	return files
		.filter((file) => file.relPath.toLowerCase().endsWith(".pptx"))
		.map((file) => {
			const specRel = file.relPath.slice(0, -".pptx".length) + ".deck.json";
			return {
				path: file.path,
				name: file.name,
				specPath: `${file.path.slice(0, -".pptx".length)}.deck.json`,
				hasSpec: specNames.has(specRel),
			};
		})
		.sort((left, right) => left.name.localeCompare(right.name));
}

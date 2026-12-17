/**
 * 路径约定：
 *  - 交付物永远是 `.pptx`；统一标准的事实源是旁边的 `<name>.deck.json`。
 *  - 工具入参可以写相对路径，按会话 cwd 解析。
 *
 * 不用 node:path：插件打包成浏览器模块，路径运算必须自带。
 */

export function isAbsolutePath(input: string): boolean {
	return input.startsWith("/") || /^[A-Za-z]:[\\/]/.test(input) || input.startsWith("\\\\");
}

export function normalizeSlashes(input: string): string {
	return input.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
}

/** 把用户/模型给的路径变成绝对路径。 */
export function resolvePptPath(cwd: string, input: string): string {
	const trimmed = input.trim();
	const base = normalizeSlashes(cwd).replace(/\/$/, "");
	if (isAbsolutePath(trimmed)) return normalizeSlashes(trimmed);
	if (base.length === 0) throw new Error("缺少会话工作目录，无法解析相对路径");
	return `${base}/${normalizeSlashes(trimmed)}`.replace(/^\/\//, "/");
}

export function directoryOf(path: string): string {
	const normalized = normalizeSlashes(path);
	const index = normalized.lastIndexOf("/");
	return index > 0 ? normalized.slice(0, index) : "";
}

export function fileNameOf(path: string): string {
	const normalized = normalizeSlashes(path);
	return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/** `<name>.pptx` → `<name>.deck.json`；`.deck.json` 输入返回自身。 */
export function deckSidecarPath(pptxPath: string): string {
	const normalized = normalizeSlashes(pptxPath);
	if (normalized.toLowerCase().endsWith(".deck.json")) return normalized;
	if (!normalized.toLowerCase().endsWith(".pptx")) {
		throw new Error(`只支持 .pptx：${fileNameOf(normalized)}`);
	}
	return `${normalized.slice(0, -".pptx".length)}.deck.json`;
}

/** 调用方可能直接给 `.deck.json`，这里换回交付物路径。 */
export function pptxPathFor(input: string): string {
	const normalized = normalizeSlashes(input);
	if (normalized.toLowerCase().endsWith(".deck.json")) {
		return `${normalized.slice(0, -".deck.json".length)}.pptx`;
	}
	if (!normalized.toLowerCase().endsWith(".pptx")) {
		throw new Error(`只支持 .pptx 或 .deck.json：${fileNameOf(normalized)}`);
	}
	return normalized;
}

export function base64ToBytes(base64: string): Uint8Array {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
	const chunks: string[] = [];
	const chunkSize = 0x8000;
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
	}
	return btoa(chunks.join(""));
}

import type { PluginFsApi } from "@vetta-org/plugin-sdk";
import { vi } from "vitest";
import { base64ToBytes } from "../src/domain/files";

export interface MemoryFile {
	text?: string;
	base64?: string;
}

/** 只实现工具箱真正用到的宿主 fs 面；写入走内存，路径规则与真实宿主一致。 */
export function createMemoryFs(initial: Record<string, MemoryFile> = {}): {
	fs: PluginFsApi;
	files: Map<string, MemoryFile>;
} {
	const files = new Map<string, MemoryFile>(Object.entries(initial));
	const fs = {
		stat: vi.fn(async (path: string) => {
			const file = files.get(path);
			if (!file) return null;
			const bytes = file.base64 ? base64ToBytes(file.base64).byteLength : (file.text?.length ?? 0);
			return { size: bytes, modifiedAt: 0, createdAt: 0 };
		}),
		readFile: vi.fn(async (path: string) => {
			const file = files.get(path);
			if (!file?.text) throw new Error(`ENOENT ${path}`);
			return { content: file.text, encoding: "utf8" as const };
		}),
		readBinaryFile: vi.fn(async (path: string) => {
			const file = files.get(path);
			if (!file?.base64) throw new Error(`ENOENT ${path}`);
			return { data: file.base64, mimeType: "image/png", size: base64ToBytes(file.base64).byteLength };
		}),
		writeFile: vi.fn(async (path: string, content: string, encoding?: "utf8" | "base64") => {
			files.set(path, encoding === "base64" ? { base64: content } : { text: content });
		}),
		listFilesRecursive: vi.fn(async () =>
			[...files.keys()].map((path) => ({
				path,
				name: path.slice(path.lastIndexOf("/") + 1),
				relPath: path,
			})),
		),
	} as unknown as PluginFsApi;
	return { fs, files };
}

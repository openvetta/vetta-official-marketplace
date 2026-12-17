import { useTranslation } from "@vetta-org/plugin-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { listPptDeckFiles } from "../../../domain/deck-store";
import type { PptDeckFileEntry } from "../../../domain/deck-store";
import { getPptToolboxRuntime } from "../../../runtime";
import { PPT_TOOLBOX_REFRESH_EVENT } from "../../../shared/events/ppt-toolbox-refresh";

export interface PptDeckListState {
	files: PptDeckFileEntry[];
	loading: boolean;
	error: string;
	/** 每次成功扫描递增，供选中项的读取 Effect 在文件变化后重新读盘。 */
	version: number;
	refresh: () => void;
}

/**
 * 列表状态机：用请求序号丢弃迟到的结果，切换项目时旧响应不会覆盖新目录。
 * 工具写完文件派发刷新事件，视图不必等用户手动点刷新。
 */
export function usePptDeckList(cwd: string | null): PptDeckListState {
	const { t } = useTranslation();
	const [files, setFiles] = useState<PptDeckFileEntry[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [version, setVersion] = useState(0);
	const requestId = useRef(0);
	const [tick, setTick] = useState(0);

	useEffect(() => {
		const current = ++requestId.current;
		const runtime = getPptToolboxRuntime();
		if (!cwd || !runtime) {
			setFiles([]);
			setLoading(false);
			setError("");
			return;
		}
		setLoading(true);
		setError("");
		listPptDeckFiles(runtime.fs, cwd)
			.then((entries) => {
				if (current !== requestId.current) return;
				setFiles(entries);
				setLoading(false);
				setVersion((value) => value + 1);
			})
			.catch((cause: unknown) => {
				if (current !== requestId.current) return;
				setFiles([]);
				setLoading(false);
				setError(cause instanceof Error ? cause.message : String(cause));
				runtime.notify({ message: t("view.error.scan"), error: cause });
			});
	}, [cwd, tick, t]);

	const refresh = useCallback(() => setTick((value) => value + 1), []);

	useEffect(() => {
		const listener = (): void => refresh();
		window.addEventListener(PPT_TOOLBOX_REFRESH_EVENT, listener);
		return () => window.removeEventListener(PPT_TOOLBOX_REFRESH_EVENT, listener);
	}, [refresh]);

	return { files, loading, error, version, refresh };
}

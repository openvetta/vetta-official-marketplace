import { useTranslation } from "@vetta-org/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import type { PptDeckSource } from "../../../domain/deck-store";
import { readPptDeck } from "../../../domain/deck-store";
import { getPptToolboxRuntime } from "../../../runtime";

export interface PptDeckSourceState {
	source: PptDeckSource | null;
	loading: boolean;
	error: string;
}

/** 读取选中的演示文稿：拿到源文件（sidecar）或按文本层导入，同样用请求序号防迟到覆盖。 */
export function usePptDeckSource(
	cwd: string | null,
	selectedPath: string | null,
	reloadKey = 0,
): PptDeckSourceState {
	const { t } = useTranslation();
	const [source, setSource] = useState<PptDeckSource | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const requestId = useRef(0);

	useEffect(() => {
		const current = ++requestId.current;
		const runtime = getPptToolboxRuntime();
		if (!cwd || !selectedPath) {
			setSource(null);
			setLoading(false);
			setError("");
			return;
		}
		if (!runtime) {
			setSource(null);
			setLoading(false);
			setError("PPT Toolbox is not active");
			return;
		}
		setLoading(true);
		setError("");
		setSource(null);
		readPptDeck(runtime.fs, { path: selectedPath, cwd })
			.then((next) => {
				if (current !== requestId.current) return;
				setSource(next);
				setLoading(false);
			})
			.catch((cause: unknown) => {
				if (current !== requestId.current) return;
				setSource(null);
				setLoading(false);
				setError(cause instanceof Error ? cause.message : String(cause));
				runtime.notify({ message: t("view.error.read"), error: cause });
			});
	}, [cwd, selectedPath, reloadKey, t]);

	return { source, loading, error };
}

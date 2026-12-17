import { useActiveConversation, useTranslation } from "@vetta-org/plugin-sdk";
import { useState, type JSX } from "react";
import { DeckDetail } from "./deck-detail";
import { EmptySurface } from "./empty-surface";
import { usePptDeckList } from "../hooks/use-deck-list";
import { usePptDeckSource } from "../hooks/use-deck-source";

/**
 * 「PPT 工具箱」工作区视图：列出当前会话工作目录里的演示文稿，
 * 选中后展示大纲与逐页预览；扫描与读取失败通过 runtime 上报宿主 Toast。
 */
export function PptToolboxView(): JSX.Element {
	const { t } = useTranslation();
	const conversation = useActiveConversation();
	const cwd = conversation.cwd;
	const list = usePptDeckList(cwd);
	const [selectedPath, setSelectedPath] = useState<string | null>(null);
	const detail = usePptDeckSource(cwd, selectedPath, list.version);

	if (!cwd) {
		return <EmptySurface title={t("view.noProject.title")} hint={t("view.noProject.hint")} />;
	}

	const selectedFile = list.files.find((file) => file.path === selectedPath);

	return (
		<div className="flex h-full min-h-0 flex-col gap-5 overflow-hidden p-6">
			<header className="flex flex-wrap items-end justify-between gap-4">
				<div className="min-w-0">
					<h1 className="text-xl font-semibold text-foreground">{t("view.title")}</h1>
					<p className="mt-1 text-xs text-muted-foreground">
						{t("view.subtitle", { count: String(list.files.length) })}
					</p>
				</div>
				<button
					type="button"
					onClick={list.refresh}
					disabled={list.loading}
					className="rounded-lg border border-border px-3 py-1.5 text-xs text-foreground transition hover:bg-muted disabled:opacity-50"
				>
					{list.loading ? t("view.scanning") : t("view.refresh")}
				</button>
			</header>

			{list.error ? (
				<p className="rounded-lg border border-border bg-card p-3 text-sm text-muted-foreground">
					{list.error}
				</p>
			) : null}

			{list.files.length === 0 ? (
				<EmptySurface title={t("view.empty.title")} hint={t("view.empty.hint")} />
			) : (
				<div className="flex min-h-0 flex-1 gap-5 overflow-hidden">
					<nav className="flex w-64 shrink-0 flex-col gap-1 overflow-y-auto pr-1">
						{list.files.map((file) => (
							<button
								key={file.path}
								type="button"
								onClick={() => setSelectedPath(file.path)}
								className={`flex flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition ${
									file.path === selectedPath
										? "border-border bg-muted"
										: "border-transparent hover:bg-muted/60"
								}`}
							>
								<span className="truncate text-sm font-medium text-foreground">{file.name}</span>
								<span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
									<span className={file.hasSpec ? "text-emerald-600" : ""}>
										{file.hasSpec ? t("view.sidecar.yes") : t("view.sidecar.no")}
									</span>
								</span>
							</button>
						))}
					</nav>

					<section className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
						{detail.error ? (
							<p className="rounded-lg border border-border bg-card p-3 text-sm text-muted-foreground">
								{detail.error}
							</p>
						) : null}
						{detail.source ? (
							<DeckDetail source={detail.source} file={selectedFile} />
						) : selectedPath ? (
							<p className="text-sm text-muted-foreground">{t("view.reading")}</p>
						) : (
							<p className="text-sm text-muted-foreground">{t("view.pick")}</p>
						)}
					</section>
				</div>
			)}
		</div>
	);
}

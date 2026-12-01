import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, INPUT_FILL_CLASS, Input, Spin, cn } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { HandoffKind } from "../../../domain/handoff-prompts";
import { checkRepoFolder, cloneTarget } from "../../../domain/repo-locator";
import type { WorkbenchStore } from "../../../domain/workbench-store";
import { ModalDialog } from "../../../shared/components/modal-dialog";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";
import { IS_WINDOWS, trimTrailingSeparators } from "../../../shared/state/platform";

type Mode = "existing" | "clone";

function ModeCard({ icon, title, hint, selected, onSelect }: { icon: OcticonName; title: string; hint: string; selected: boolean; onSelect: () => void }): ReactElement {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onSelect}
            className={cn(
                "relative flex flex-1 flex-col items-start gap-3 rounded-2xl border p-4 text-left transition-colors",
                selected ? "border-primary/50 bg-primary/[0.07]" : "border-border/60 bg-muted/30 hover:border-border hover:bg-muted/60",
            )}
        >
            {/* Radio indicator */}
            <span
                aria-hidden
                className={cn(
                    "absolute top-3.5 right-3.5 flex size-4 items-center justify-center rounded-full border transition-colors",
                    selected ? "border-primary bg-primary" : "border-muted-foreground/40",
                )}
            >
                {selected ? <span className="size-1.5 rounded-full bg-primary-foreground" /> : null}
            </span>
            <span className={cn("flex size-9 items-center justify-center rounded-xl transition-colors", selected ? "bg-primary/15 text-primary" : "bg-background text-muted-foreground")}>
                <Octicon name={icon} />
            </span>
            <span className="min-w-0 pr-5">
                <span className="block text-[13px] font-medium">{title}</span>
                <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">{hint}</span>
            </span>
        </button>
    );
}

/** Text field with a leading icon; quieter focus ring than the host default. */
function PathField({ label, value, placeholder, onChange, invalid, disabled }: { label: string; value: string; placeholder: string; onChange: (value: string) => void; invalid: boolean; disabled: boolean }): ReactElement {
    return (
        <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium">{label}</span>
            <span className="relative flex items-center">
                <Octicon name="directory" className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" />
                <Input
                    autoFocus
                    placeholder={placeholder}
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                    className={`${INPUT_FILL_CLASS} h-9 pl-8 font-mono focus-visible:ring-2 focus-visible:ring-primary/20`}
                    aria-invalid={invalid ? true : undefined}
                    disabled={disabled}
                />
            </span>
        </label>
    );
}

/** Quick-pick chips under a path field. */
function PathChips({ label, paths, onPick }: { label: string; paths: string[]; onPick: (path: string) => void }): ReactElement | null {
    if (!paths.length) return null;
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">{label}</span>
            {paths.map((path) => (
                <button
                    key={path}
                    type="button"
                    onClick={() => onPick(path)}
                    className="max-w-full truncate rounded-full bg-muted/60 px-2.5 py-0.5 font-mono text-[11px] text-foreground/80 transition-colors hover:bg-muted"
                >
                    {path}
                </button>
            ))}
        </div>
    );
}

/**
 * Shown when the item's repository has no known local clone. The AI must work inside that
 * repository, so the user either points at the existing clone (verified) or lets us clone it.
 */
export function RepoLocationDialog({
    repo,
    action,
    cloneParents,
    store,
    onClose,
    onReady,
}: {
    repo: string;
    action: HandoffKind;
    cloneParents: string[];
    store: WorkbenchStore;
    onClose: () => void;
    /** Starts the hand-off in the verified clone. */
    onReady: (folder: string) => Promise<void>;
}): ReactElement {
    const { t } = useTranslation();
    const [mode, setMode] = useState<Mode>("existing");
    const [path, setPath] = useState("");
    const [parent, setParent] = useState(cloneParents[0] ?? "");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<"checking" | "cloning" | null>(null);

    const target = parent.trim() ? cloneTarget(parent.trim(), repo) : null;

    async function pickExisting(): Promise<void> {
        const folder = trimTrailingSeparators(path);
        if (!folder) return;
        setBusy("checking");
        setError(null);
        try {
            const check = await checkRepoFolder(store.gh, folder, repo);
            if (check.kind === "missing") return setError(t("location.error.missing"));
            if (check.kind === "not-git") return setError(t("location.error.notGit", { repo }));
            if (check.kind === "other-repo") {
                return setError(check.repo ? t("location.error.otherRepo", { found: check.repo, repo }) : t("location.error.notGithub", { repo }));
            }
            await onReady(folder);
            onClose();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
            setBusy(null);
        }
    }

    async function cloneAndStart(): Promise<void> {
        const base = trimTrailingSeparators(parent);
        if (!base) return;
        setBusy("cloning");
        setError(null);
        try {
            if (!(await store.gh.directoryExists(base))) return setError(t("location.error.parentMissing"));
            const folder = await store.cloneRepo(repo, base);
            await onReady(folder);
            onClose();
        } catch (reason) {
            setError(t("location.error.clone", { message: reason instanceof Error ? reason.message : String(reason) }));
        } finally {
            setBusy(null);
        }
    }

    const submit = mode === "existing" ? pickExisting : cloneAndStart;
    const canSubmit = !busy && (mode === "existing" ? path.trim().length > 0 : Boolean(target));

    return (
        <ModalDialog
            size="md"
            icon="repo"
            title={t("location.title", { repo })}
            description={t("location.description", { action: t(`handoff.${action}`) })}
            closeLabel={t("common.close")}
            onClose={() => {
                if (!busy) onClose();
            }}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose} disabled={busy !== null}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={!canSubmit}>
                        {busy ? <Spin size="sm" /> : <Octicon name={mode === "existing" ? "arrow-right" : "download"} />}
                        {busy === "cloning" ? t("location.cloning") : busy === "checking" ? t("location.checking") : t(mode === "existing" ? "location.useExisting" : "location.clone")}
                    </Button>
                </>
            }
        >
            <form
                className="flex flex-col gap-4 pt-1"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (canSubmit) void submit();
                }}
            >
                <div role="radiogroup" aria-label={t("location.title", { repo })} className="grid grid-cols-2 gap-2.5">
                    <ModeCard
                        icon="directory"
                        title={t("location.mode.existing")}
                        hint={t("location.mode.existing.hint")}
                        selected={mode === "existing"}
                        onSelect={() => {
                            setMode("existing");
                            setError(null);
                        }}
                    />
                    <ModeCard
                        icon="download"
                        title={t("location.mode.clone")}
                        hint={t("location.mode.clone.hint")}
                        selected={mode === "clone"}
                        onSelect={() => {
                            setMode("clone");
                            setError(null);
                        }}
                    />
                </div>

                <div className="flex flex-col gap-2 rounded-2xl bg-muted/30 p-4">
                    {mode === "existing" ? (
                        <>
                            <PathField
                                label={t("location.path")}
                                value={path}
                                placeholder={`${IS_WINDOWS ? "C:\\Users\\me\\code\\" : "/Users/me/code/"}${repo.split("/")[1] ?? ""}`}
                                onChange={setPath}
                                invalid={Boolean(error)}
                                disabled={busy !== null}
                            />
                            <PathChips label={t("location.guess")} paths={cloneParents.map((folder) => cloneTarget(folder, repo))} onPick={setPath} />
                        </>
                    ) : (
                        <>
                            <PathField label={t("location.parent")} value={parent} placeholder={IS_WINDOWS ? "C:\\Users\\me\\code" : "/Users/me/code"} onChange={setParent} invalid={Boolean(error)} disabled={busy !== null} />
                            <PathChips label={t("location.codeFolders")} paths={cloneParents.length > 1 ? cloneParents : []} onPick={setParent} />
                            {target ? (
                                <div className="flex items-center gap-2 rounded-xl bg-background px-3 py-2 text-[11px]">
                                    <Octicon name="repo" className="size-3.5 text-muted-foreground" />
                                    <span className="text-muted-foreground">{t("location.target")}</span>
                                    <code className="min-w-0 flex-1 truncate font-mono text-foreground">{target}</code>
                                </div>
                            ) : null}
                            {busy === "cloning" ? <p className="m-0 text-[11px] text-muted-foreground">{t("location.cloningHint")}</p> : null}
                        </>
                    )}

                    {error ? (
                        <p role="alert" className="m-0 flex items-start gap-1.5 rounded-lg bg-red-500/10 px-2.5 py-2 text-xs text-red-600 dark:text-red-400">
                            <Octicon name="alert" className="mt-px size-3.5" />
                            {error}
                        </p>
                    ) : null}
                </div>

                <p className="m-0 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    <Octicon name="info" className="mt-0.5 size-3 shrink-0" />
                    {t("location.remember")}
                </p>
            </form>
        </ModalDialog>
    );
}

import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, INPUT_FILL_CLASS, Input } from "@vetta-org/ui";
import { useState, type ReactElement } from "react";
import type { GhClient } from "../../../domain/gh-client";
import { ModalDialog } from "../../../shared/components/modal-dialog";
import { trimTrailingSeparators } from "../../../shared/state/platform";

/**
 * Asks where a new session should run. For repository work the folder should be a clone;
 * any existing folder is accepted (the AI is then told to clone first).
 */
export function FolderDialog({
    repo,
    gh,
    suggestions,
    onClose,
    onPick,
}: {
    repo: string | null;
    gh: GhClient;
    suggestions: string[];
    onClose: () => void;
    onPick: (folder: string) => Promise<void>;
}): ReactElement {
    const { t } = useTranslation();
    const [path, setPath] = useState(suggestions[0] ?? "");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function submit(): Promise<void> {
        const folder = trimTrailingSeparators(path);
        if (!folder) return;
        setBusy(true);
        setError(null);
        try {
            if (!(await gh.directoryExists(folder))) {
                setError(t("folder.missing"));
                return;
            }
            await onPick(folder);
            onClose();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
            setBusy(false);
        }
    }

    return (
        <ModalDialog
            title={t("folder.title")}
            description={t("folder.description")}
            icon="repo"
            closeLabel={t("common.close")}
            onClose={onClose}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose} disabled={busy}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={!path.trim() || busy}>
                        {busy ? t("common.working") : t("folder.start")}
                    </Button>
                </>
            }
        >
            <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                }}
            >
                <Input
                    aria-label={t("folder.path")}
                    placeholder="/Users/me/code/project"
                    value={path}
                    onChange={(event) => setPath(event.target.value)}
                    className={`${INPUT_FILL_CLASS} font-mono`}
                    aria-invalid={error ? true : undefined}
                />
                {error ? (
                    <p role="alert" className="m-0 text-xs text-destructive">
                        {error}
                    </p>
                ) : null}
                {suggestions.length > 1 ? (
                    <div className="flex flex-wrap gap-1">
                        {suggestions.map((folder) => (
                            <Button key={folder} type="button" size="xs" variant="ghost" className="max-w-full font-mono" onClick={() => setPath(folder)}>
                                <span className="truncate">{folder}</span>
                            </Button>
                        ))}
                    </div>
                ) : null}
                <p className="m-0 text-[11px] leading-relaxed text-muted-foreground">{t("folder.hint")}</p>
            </form>
        </ModalDialog>
    );
}

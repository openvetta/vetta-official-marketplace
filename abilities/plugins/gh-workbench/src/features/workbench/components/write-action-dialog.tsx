import { useTranslation } from "@vetta-org/plugin-sdk";
import {
    Button,
    SELECT_TRIGGER_CLASS,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    TEXTAREA_FILL_CLASS,
} from "@vetta-org/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { GhClient } from "../../../domain/gh-client";
import { listRepoLabels, writeActionArgs, type MergeMethod, type RepoLabel, type WriteAction, type WriteTarget } from "../../../domain/write-actions";
import { ModalDialog } from "../../../shared/components/modal-dialog";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";

const ICON: Record<WriteAction["type"], OcticonName> = {
    comment: "comment",
    approve: "check",
    "request-changes": "review",
    merge: "merge",
    "add-labels": "tag",
    close: "issue-closed",
    reopen: "issue-reopened",
    ready: "eye",
};

export type WriteActionType = WriteAction["type"];

/** Collects what one write needs, shows the exact command, and runs it only after the user confirms. */
export function WriteActionDialog({
    type,
    target,
    gh,
    onClose,
    onConfirm,
}: {
    type: WriteActionType;
    target: WriteTarget;
    gh: GhClient;
    onClose: () => void;
    onConfirm: (action: WriteAction) => Promise<void>;
}): ReactElement {
    const { t } = useTranslation();
    const [body, setBody] = useState("");
    const [method, setMethod] = useState<MergeMethod>("squash");
    const [deleteBranch, setDeleteBranch] = useState(true);
    const [labels, setLabels] = useState<RepoLabel[] | null>(null);
    const [picked, setPicked] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (type !== "add-labels") return;
        let cancelled = false;
        listRepoLabels(gh, target.repo)
            .then((list) => {
                if (!cancelled) setLabels(list);
            })
            .catch(() => {
                if (!cancelled) setLabels([]);
            });
        return () => {
            cancelled = true;
        };
    }, [gh, target.repo, type]);

    const action: WriteAction | null = (() => {
        switch (type) {
            case "approve":
                return { type, body };
            case "request-changes":
            case "comment":
                return body.trim() ? { type, body } : null;
            case "merge":
                return { type, method, deleteBranch };
            case "add-labels":
                return picked.length ? { type, labels: picked } : null;
            case "close":
            case "reopen":
            case "ready":
                return { type };
        }
    })();

    const needsBody = type === "approve" || type === "request-changes" || type === "comment";
    const destructive = type === "close" || type === "merge";

    async function confirm(): Promise<void> {
        if (!action) return;
        setBusy(true);
        try {
            await onConfirm(action);
            onClose();
        } finally {
            setBusy(false);
        }
    }

    return (
        <ModalDialog
            title={t(`write.${type}.title`, { ref: `${target.repo}#${target.number}` })}
            description={t(`write.${type}.description`)}
            icon={ICON[type]}
            closeLabel={t("common.close")}
            onClose={onClose}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose} disabled={busy}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant={destructive ? "destructive" : "primary"} onClick={() => void confirm()} disabled={!action || busy}>
                        {busy ? t("common.working") : t(`write.${type}.confirm`)}
                    </Button>
                </>
            }
        >
            <div className="flex flex-col gap-3">
                {needsBody ? (
                    <textarea
                        aria-label={t("write.body")}
                        placeholder={t(type === "approve" ? "write.body.optional" : "write.body")}
                        value={body}
                        onChange={(event) => setBody(event.target.value)}
                        rows={8}
                        className={`${TEXTAREA_FILL_CLASS} w-full resize-y`}
                    />
                ) : null}
                {type === "merge" ? (
                    <div className="flex flex-wrap items-center gap-3">
                        <Select value={method} onValueChange={(value) => setMethod(value as MergeMethod)}>
                            <SelectTrigger aria-label={t("write.merge.method")} className={`${SELECT_TRIGGER_CLASS} h-8`}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent {...PLUGIN_SCOPE_PROPS}>
                                <SelectItem value="squash">{t("write.merge.squash")}</SelectItem>
                                <SelectItem value="merge">{t("write.merge.merge")}</SelectItem>
                                <SelectItem value="rebase">{t("write.merge.rebase")}</SelectItem>
                            </SelectContent>
                        </Select>
                        <label className="flex items-center gap-2 text-xs">
                            <Switch checked={deleteBranch} onCheckedChange={setDeleteBranch} aria-label={t("write.merge.deleteBranch")} />
                            {t("write.merge.deleteBranch")}
                        </label>
                    </div>
                ) : null}
                {type === "add-labels" ? (
                    labels === null ? (
                        <p className="m-0 text-xs text-muted-foreground">{t("common.loading")}</p>
                    ) : labels.length ? (
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("write.labels")}>
                            {labels.map((label) => {
                                const on = picked.includes(label.name);
                                return (
                                    <Button
                                        key={label.name}
                                        size="xs"
                                        variant={on ? "secondary" : "ghost"}
                                        aria-pressed={on}
                                        className="rounded-full"
                                        onClick={() => setPicked(on ? picked.filter((name) => name !== label.name) : [...picked, label.name])}
                                    >
                                        <span className="size-1.5 rounded-full" style={{ backgroundColor: `#${label.color}` }} />
                                        {label.name}
                                        {on ? <Octicon name="check" className="size-3" /> : null}
                                    </Button>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="m-0 text-xs text-muted-foreground">{t("write.labels.none")}</p>
                    )
                ) : null}
                {action ? (
                    <div className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">{t("write.command")}</span>
                        <code className="rounded-lg bg-muted px-2.5 py-1.5 font-mono text-[11px] break-all">
                            gh {writeActionArgs(target, action).map((arg) => (/[\s"']/.test(arg) ? JSON.stringify(arg) : arg)).join(" ")}
                        </code>
                    </div>
                ) : null}
            </div>
        </ModalDialog>
    );
}

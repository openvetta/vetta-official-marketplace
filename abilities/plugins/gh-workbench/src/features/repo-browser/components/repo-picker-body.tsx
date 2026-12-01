import { useTranslation } from "@vetta-org/plugin-sdk";
import { Button, INPUT_FILL_CLASS, Input, cn } from "@vetta-org/ui";
import { useMemo, useState, type ReactElement } from "react";
import { parseRepoInput } from "../../../domain/repo-input";
import { Octicon } from "../../../shared/components/octicon";

/** Type `owner/name` (or paste a URL), or pick from recent and known repositories. */
export function RepoPickerBody({ suggestions, onPick }: { suggestions: readonly string[]; onPick: (repo: string) => void }): ReactElement {
    const { t } = useTranslation();
    const [text, setText] = useState("");
    const parsed = parseRepoInput(text);
    const needle = text.trim().toLowerCase();
    const matches = useMemo(() => suggestions.filter((repo) => !needle || repo.toLowerCase().includes(needle)).slice(0, 12), [suggestions, needle]);
    return (
        <div className="flex flex-col gap-2">
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    const pick = parsed ?? matches[0];
                    if (pick) onPick(pick);
                }}
                className="flex items-center gap-1.5"
            >
                <Input
                    autoFocus
                    aria-label={t("picker.input")}
                    placeholder={t("picker.placeholder")}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    className={cn(INPUT_FILL_CLASS, "h-8 text-xs")}
                />
                <Button type="submit" size="sm" variant="primary" disabled={!parsed && !matches.length}>
                    {t("picker.open")}
                </Button>
            </form>
            {text && !parsed && !matches.length ? <p className="m-0 px-1 text-[11px] text-muted-foreground">{t("picker.invalid")}</p> : null}
            {matches.length ? (
                <div className="flex flex-col">
                    <span className="px-1 pb-1 text-[11px] text-muted-foreground">{t(needle ? "picker.matches" : "picker.suggestions")}</span>
                    <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
                        {matches.map((repo) => (
                            <button
                                key={repo}
                                type="button"
                                onClick={() => onPick(repo)}
                                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                            >
                                <Octicon name="repo" className="size-3.5 text-muted-foreground" />
                                <span className="truncate">{repo}</span>
                            </button>
                        ))}
                    </div>
                </div>
            ) : null}
        </div>
    );
}

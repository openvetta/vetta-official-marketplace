import { Popover, PopoverContent, PopoverTrigger } from "@vetta-org/ui";
import { useState, type ReactElement, type ReactNode } from "react";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";
import { RepoPickerBody } from "./repo-picker-body";

/** A button that opens the repository picker in a popover. */
export function RepoPicker({ suggestions, onPick, trigger }: { suggestions: readonly string[]; onPick: (repo: string) => void; trigger: ReactNode }): ReactElement {
    const [open, setOpen] = useState(false);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent align="start" {...PLUGIN_SCOPE_PROPS} className="w-80">
                {open ? (
                    <RepoPickerBody
                        suggestions={suggestions}
                        onPick={(repo) => {
                            setOpen(false);
                            onPick(repo);
                        }}
                    />
                ) : null}
            </PopoverContent>
        </Popover>
    );
}

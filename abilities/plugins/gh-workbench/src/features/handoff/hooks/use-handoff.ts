import { useTranslation } from "@vetta-org/plugin-sdk";
import { useCallback, useState } from "react";
import type { WorkItem } from "../../../domain/github-types";
import type { HandoffKind } from "../../../domain/handoff-prompts";
import type { ItemDetail } from "../../../domain/item-detail";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import type { HandoffResult } from "../services/handoff-service";

/** A hand-off waiting for the user to say where the work should happen. */
export type PendingFolder =
    | {
          /** The item's repository has no known clone: pick one or clone it. */
          kind: "repo";
          repo: string;
          action: HandoffKind;
          /** Parent folders offered for a fresh clone. */
          cloneParents: string[];
          resume: (folder: string) => Promise<void>;
      }
    | {
          /** Work that is not tied to a repository (the digest): any folder will do. */
          kind: "any";
          suggestions: string[];
          resume: (folder: string) => Promise<void>;
      };

export interface HandoffController {
    busy: boolean;
    pending: PendingFolder | null;
    start: (kind: HandoffKind, item: WorkItem, detail: ItemDetail | null) => void;
    scheduleDigest: (options: { hour: number; minute: number; weekdaysOnly: boolean }) => void;
    cancel: () => void;
}

/** Runs hand-offs, guides the user when no clone is known, and reports failures through the host toast. */
export function useHandoff(deps: WorkbenchDeps): HandoffController {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [pending, setPending] = useState<PendingFolder | null>(null);

    const announce = useCallback(
        (result: HandoffResult) => {
            if (result.status === "started") deps.notify({ variant: "success", durationMs: 4000, message: t("handoff.started", { path: result.cwd }) });
        },
        [deps, t],
    );

    const start = useCallback(
        (kind: HandoffKind, item: WorkItem, detail: ItemDetail | null) => {
            setBusy(true);
            void deps.handoff
                .start(kind, item, detail)
                .then((result) => {
                    if (result.status === "started") return announce(result);
                    const settings = deps.store.getState().settings;
                    setPending({
                        kind: "repo",
                        repo: item.repo,
                        action: kind,
                        cloneParents: settings.codeRoots,
                        resume: async (folder) => {
                            const resumed = await deps.handoff.start(kind, item, detail, folder);
                            if (resumed.status === "needs-folder") throw new Error(t("location.notClone", { repo: item.repo }));
                            announce(resumed);
                        },
                    });
                })
                .catch((error: unknown) => deps.notify({ message: t("handoff.failed"), error }))
                .finally(() => setBusy(false));
        },
        [announce, deps, t],
    );

    const scheduleDigest = useCallback(
        (options: { hour: number; minute: number; weekdaysOnly: boolean }) => {
            setBusy(true);
            void deps.handoff
                .scheduleDigest(options)
                .then((result) => {
                    if (result.status === "started") return;
                    const settings = deps.store.getState().settings;
                    setPending({
                        kind: "any",
                        suggestions: [...new Set([...settings.codeRoots, ...Object.values(settings.repoPaths)])],
                        resume: async (folder) => {
                            await deps.handoff.scheduleDigest(options, folder);
                        },
                    });
                })
                .catch((error: unknown) => deps.notify({ message: t("handoff.failed"), error }))
                .finally(() => setBusy(false));
        },
        [deps, t],
    );

    return { busy, pending, start, scheduleDigest, cancel: () => setPending(null) };
}

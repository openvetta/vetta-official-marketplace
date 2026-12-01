import { useTranslation } from "@vetta-org/plugin-sdk";
import {
    Button,
    INPUT_FILL_CLASS,
    Input,
    SELECT_TRIGGER_CLASS,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    TEXTAREA_FILL_CLASS,
} from "@vetta-org/ui";
import { useState, type ReactElement, type ReactNode } from "react";
import { parseList, parsePathList, type WorkbenchSettings } from "../../../domain/workbench-settings";
import type { HandoffController } from "../../handoff/hooks/use-handoff";
import { ModalDialog } from "../../../shared/components/modal-dialog";
import { Octicon, type OcticonName } from "../../../shared/components/octicon";
import { useStoreState } from "../../../shared/state/use-store-state";
import type { WorkbenchDeps } from "../../../shared/state/workbench-deps";
import { PLUGIN_SCOPE_PROPS } from "../../../shared/state/plugin-scope";
import { IS_WINDOWS } from "../../../shared/state/platform";

const POLL_OPTIONS = [0, 2, 5, 10, 15, 30, 60];

/** A soft card grouping related controls. */
function Card({ icon, title, hint, children }: { icon?: OcticonName; title?: string; hint?: string; children: ReactNode }): ReactElement {
    return (
        <section aria-label={title} className="flex flex-col gap-3 rounded-2xl bg-muted/40 p-4">
            {title ? (
                <div>
                    <h4 className="m-0 flex items-center gap-1.5 text-[13px] font-medium">
                        {icon ? <Octicon name={icon} className="text-muted-foreground" /> : null}
                        {title}
                    </h4>
                    {hint ? <p className="m-0 mt-1 text-[11px] leading-relaxed text-muted-foreground">{hint}</p> : null}
                </div>
            ) : null}
            {children}
        </section>
    );
}

/** One labelled control on a row, label left and control right. */
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): ReactElement {
    return (
        <div className="flex items-center justify-between gap-6">
            <div className="min-w-0">
                <p className="m-0 text-[13px]">{label}</p>
                {hint ? <p className="m-0 mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{hint}</p> : null}
            </div>
            <div className="shrink-0">{children}</div>
        </div>
    );
}

/** Workbench settings: which repositories, where the clones live, background updates and the digest. */
export function SettingsDialog({ deps, handoff, onClose }: { deps: WorkbenchDeps; handoff: HandoffController; onClose: () => void }): ReactElement {
    const { t } = useTranslation();
    const { store, notify } = deps;
    const state = useStoreState(store);
    const settings = state.settings;
    const [scopes, setScopes] = useState(settings.scopes.join("\n"));
    const [roots, setRoots] = useState(settings.codeRoots.join("\n"));
    const [digestTime, setDigestTime] = useState("09:00");
    const [weekdaysOnly, setWeekdaysOnly] = useState(true);

    async function save(patch: Partial<WorkbenchSettings>): Promise<void> {
        try {
            await store.updateSettings(patch);
        } catch (error) {
            notify({ message: t("settings.saveFailed"), error });
        }
    }

    /** Lists save when the field loses focus or the dialog closes — only when they changed. */
    async function saveLists(): Promise<void> {
        const nextScopes = parseList(scopes);
        const nextRoots = parsePathList(roots);
        const patch: Partial<WorkbenchSettings> = {};
        if (nextScopes.join("\n") !== settings.scopes.join("\n")) patch.scopes = nextScopes;
        if (nextRoots.join("\n") !== settings.codeRoots.join("\n")) patch.codeRoots = nextRoots;
        if (Object.keys(patch).length) await save(patch);
    }

    async function finish(): Promise<void> {
        await saveLists();
        onClose();
    }

    async function scan(): Promise<void> {
        await saveLists();
        try {
            const count = await store.scanCodeRoots();
            notify({ message: t("settings.scanDone", { count }), variant: "success", durationMs: 3000 });
        } catch (error) {
            notify({ message: t("settings.scanFailed"), error });
        }
    }

    function scheduleDigest(): void {
        const [hour = 9, minute = 0] = digestTime.split(":").map(Number);
        void saveLists();
        handoff.scheduleDigest({ hour, minute, weekdaysOnly });
        onClose();
    }

    const mappings = Object.entries(settings.repoPaths).sort(([a], [b]) => a.localeCompare(b));

    return (
        <ModalDialog
            size="xl"
            icon="gear"
            title={t("settings.title")}
            description={t("settings.description")}
            closeLabel={t("common.close")}
            onClose={() => void finish()}
            footer={
                <>
                    <span className="mr-auto text-[11px] text-muted-foreground">{t("settings.autosave")}</span>
                    <Button variant="primary" onClick={() => void finish()}>
                        {t("settings.done")}
                    </Button>
                </>
            }
        >
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-4">
                    <Card icon="repo" title={t("settings.nav.scope")} hint={t("settings.scopes.hint")}>
                        <textarea
                            aria-label={t("settings.scopes")}
                            value={scopes}
                            onChange={(event) => setScopes(event.target.value)}
                            onBlur={() => void saveLists()}
                            rows={4}
                            placeholder={"openvetta\nmy-org/my-repo"}
                            className={`${TEXTAREA_FILL_CLASS} w-full resize-y bg-background font-mono`}
                        />
                        {parseList(scopes).length ? (
                            <div className="flex flex-wrap gap-1.5">
                                {parseList(scopes).map((scope) => (
                                    <span key={scope} className="flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-[11px]">
                                        <Octicon name={scope.includes("/") ? "repo" : "people"} className="size-3 text-muted-foreground" />
                                        {scope}
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </Card>

                    <Card icon="bell" title={t("settings.nav.updates")}>
                        <Row label={t("settings.poll")} hint={t("settings.poll.hint")}>
                            <Select value={String(settings.pollMinutes)} onValueChange={(value) => void save({ pollMinutes: Number(value) })}>
                                <SelectTrigger aria-label={t("settings.poll")} className={`${SELECT_TRIGGER_CLASS} h-8 w-36 bg-background`}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent {...PLUGIN_SCOPE_PROPS}>
                                    {POLL_OPTIONS.map((minutes) => (
                                        <SelectItem key={minutes} value={String(minutes)}>
                                            {minutes === 0 ? t("settings.poll.off") : t("settings.poll.every", { minutes })}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </Row>
                        <Row label={t("settings.notify")} hint={t("settings.notify.hint")}>
                            <Switch checked={settings.notifyNew} onCheckedChange={(notifyNew) => void save({ notifyNew })} aria-label={t("settings.notify")} />
                        </Row>
                        <Row label={t("settings.staleDays")} hint={t("settings.staleDays.hint")}>
                            <Input
                                type="number"
                                min={1}
                                max={365}
                                aria-label={t("settings.staleDays")}
                                value={settings.staleDays}
                                onChange={(event) => {
                                    const days = Number(event.target.value);
                                    if (Number.isInteger(days) && days >= 1) void save({ staleDays: days });
                                }}
                                className={`${INPUT_FILL_CLASS} h-8 w-20 bg-background text-right`}
                            />
                        </Row>
                    </Card>

                    <Card icon="calendar" title={t("settings.nav.digest")} hint={t("settings.digest.hint")}>
                        <div className="flex flex-wrap items-center gap-3">
                            <Input
                                type="time"
                                aria-label={t("settings.digest.time")}
                                value={digestTime}
                                onChange={(event) => setDigestTime(event.target.value)}
                                className={`${INPUT_FILL_CLASS} h-8 w-28 bg-background`}
                            />
                            <label className="flex items-center gap-2 text-[13px]">
                                <Switch checked={weekdaysOnly} onCheckedChange={setWeekdaysOnly} aria-label={t("settings.digest.weekdays")} />
                                {t("settings.digest.weekdays")}
                            </label>
                            <Button size="sm" variant="secondary" className="ml-auto" onClick={scheduleDigest} disabled={handoff.busy || !digestTime}>
                                <Octicon name="calendar" />
                                {t("settings.digest.create")}
                            </Button>
                        </div>
                    </Card>
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                    <Card icon="directory" title={t("settings.nav.clones")} hint={t("settings.roots.hint")}>
                        <textarea
                            aria-label={t("settings.roots")}
                            value={roots}
                            onChange={(event) => setRoots(event.target.value)}
                            onBlur={() => void saveLists()}
                            rows={3}
                            placeholder={IS_WINDOWS ? "C:\\Users\\me\\code" : "/Users/me/code"}
                            className={`${TEXTAREA_FILL_CLASS} w-full resize-y bg-background font-mono`}
                        />
                        <div className="flex items-center gap-3">
                            {store.gh.canScan ? (
                            <Button size="sm" variant="secondary" onClick={() => void scan()} disabled={state.scanning || !parsePathList(roots).length}>
                                <Octicon name="search" className={state.scanning ? "animate-pulse" : undefined} />
                                {state.scanning ? t("settings.scanning") : t("settings.scan")}
                            </Button>
                            ) : (
                                <span className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                                    <Octicon name="info" className="mt-0.5 size-3 shrink-0" />
                                    {t("settings.scan.windows")}
                                </span>
                            )}
                            <span className="text-[11px] text-muted-foreground">{t("settings.mapped", { count: mappings.length })}</span>
                        </div>
                    </Card>

                    <Card icon="repo" title={t("settings.mappings")} hint={t("settings.mappings.hint")}>
                        {mappings.length ? (
                            <ul className="m-0 flex max-h-72 list-none flex-col gap-1 overflow-y-auto p-0">
                                {mappings.map(([repo, path]) => (
                                    <li key={repo} className="flex items-center gap-3 rounded-xl bg-background px-3 py-2">
                                        <div className="min-w-0 flex-1">
                                            <p className="m-0 truncate text-[12px] font-medium">{repo}</p>
                                            <p className="m-0 truncate font-mono text-[11px] text-muted-foreground" title={path}>
                                                {path}
                                            </p>
                                        </div>
                                        <Button
                                            variant="ghost"
                                            size="icon-xs"
                                            aria-label={t("settings.unmap", { repo })}
                                            onClick={() => void store.setRepoPath(repo, null).catch((error: unknown) => notify({ message: t("settings.saveFailed"), error }))}
                                        >
                                            <Octicon name="x" />
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="m-0 text-xs text-muted-foreground">{t("settings.mappings.empty")}</p>
                        )}
                    </Card>
                </div>
            </div>
        </ModalDialog>
    );
}

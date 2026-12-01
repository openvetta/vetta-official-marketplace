import { z } from "zod";

export const RECENT_REPO_LIMIT = 8;

export const SettingsSchema = z.object({
    /** Board scope: `owner` (user or org) or `owner/name`. Empty = everything involving me. */
    scopes: z.array(z.string()).catch([]),
    /** Parent folders scanned for local clones. */
    codeRoots: z.array(z.string()).catch([]),
    /** `owner/name` (lower-case) → local clone path; filled by scans, the activity tab and the user. */
    repoPaths: z.record(z.string(), z.string()).catch({}),
    /** Background refresh interval in minutes; 0 turns background checks off. */
    pollMinutes: z.number().int().min(0).max(120).catch(5),
    /** Board items untouched for this many days count as stale. */
    staleDays: z.number().int().min(1).max(365).catch(7),
    /** Toast when new items need me. */
    notifyNew: z.boolean().catch(true),
    /** Repositories opened in the repository view, most recent first. */
    recentRepos: z.array(z.string()).max(RECENT_REPO_LIMIT).catch([]),
});

export type WorkbenchSettings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: WorkbenchSettings = {
    scopes: [],
    codeRoots: [],
    repoPaths: {},
    pollMinutes: 5,
    staleDays: 7,
    notifyNew: true,
    recentRepos: [],
};

export function parseSettings(raw: unknown): WorkbenchSettings {
    const parsed = SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...(typeof raw === "object" && raw !== null ? raw : {}) });
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

/** Splits a free-text list (commas, spaces or new lines) into trimmed unique entries. */
/** One folder path per line (or comma-separated); spaces inside a path are kept. */
export function parsePathList(text: string): string[] {
    return [...new Set(text.split(/[\n,]+/).map((entry) => entry.trim()).filter(Boolean))];
}

export function parseList(text: string): string[] {
    return [...new Set(text.split(/[\s,]+/).map((entry) => entry.trim()).filter(Boolean))];
}

/** Windows has no POSIX `find`; its `find.exe` searches text and cannot list folders. */
export const IS_WINDOWS = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

/** Drops trailing `/` or `\` so paths join cleanly on every platform. */
export function trimTrailingSeparators(path: string): string {
    return path.trim().replace(/[\\/]+$/, "");
}

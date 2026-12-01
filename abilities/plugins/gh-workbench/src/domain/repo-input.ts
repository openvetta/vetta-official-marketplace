const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;

/** Accepts `owner/name` or a GitHub URL (https, ssh, with or without `.git`); returns `owner/name` or `null`. */
export function parseRepoInput(text: string): string | null {
    const trimmed = text.trim().replace(/\/+$/, "").replace(/\.git$/, "");
    const fromUrl = /github\.com[/:]([\w.-]+\/[\w.-]+)/i.exec(trimmed)?.[1];
    const candidate = fromUrl ?? trimmed;
    return REPO_PATTERN.test(candidate) ? candidate : null;
}

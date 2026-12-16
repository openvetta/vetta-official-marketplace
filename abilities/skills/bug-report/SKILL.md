---
name: bug-report
description: >-
  Report a bug in Vetta (Open Vetta) to the official GitHub issue tracker. Use when the user
  wants to report a problem, crash, error, regression or unexpected behavior in Vetta, including
  "提交 bug", "反馈问题", "报个 issue", "report a bug" or "file an issue". Drafts a clear issue with
  the user, checks for duplicates, then submits it through the GitHub CLI after explicit approval.
  Not for usage questions, feature ideas, or security vulnerabilities.
version: 1.0.0
---

# Report a bug in Vetta

Help the user turn a problem they hit in Vetta into a clear issue on
[openvetta/open-vetta](https://github.com/openvetta/open-vetta/issues). The user describes the
problem; you write the issue and submit it with `gh` only after they approve the final draft.

## 1. Route the request first

- **Bug** (crash, error, broken behavior, regression): continue below.
- **Usage question or "how do I…"**: point the user to GitHub Discussions Q&A
  (https://github.com/openvetta/open-vetta/discussions/new?category=q-a). Do not open an issue.
- **Feature idea**: point the user to Discussions Ideas
  (https://github.com/openvetta/open-vetta/discussions/new?category=ideas). Do not open a bug issue.
- **Security vulnerability**: never open a public issue. Send the user to the private advisory page
  (https://github.com/openvetta/open-vetta/security/advisories/new).

## 2. Gather the facts

Use what the conversation already contains and ask only for what is missing, in one short message:

- What happened, and what did the user expect instead?
- Minimal steps to reproduce.
- Vetta version (Settings → General). Never guess it; ask the user if it is not known.
- How Vetta was installed: Official installer (openvetta.com) / Built from source (lite) /
  Built from source / Other.
- Platform: Windows / macOS (Apple Silicon) / macOS (Intel) / Linux / Other. Infer it from the
  environment when reliable, otherwise ask.
- Optional: relevant log excerpt, screenshots, plugins or marketplace sources involved.

Never ask the user to paste API keys, tokens, cookies or private files. If they already included
secrets in the conversation, redact them from the issue.

## 3. Check the GitHub CLI

Run `gh --version`. If `gh` is missing, ask for permission before installing anything:

- macOS: if `brew --version` works, run `brew install gh`; otherwise link the official installer
  (https://cli.github.com/). Do not install Homebrew.
- Windows: run
  `winget install --id GitHub.cli --source winget --exact --accept-package-agreements --accept-source-agreements`
  when `winget` exists; the user may see a UAC prompt and should click Yes. Otherwise link the
  official installer. Do not install another package manager.
- Linux: use the existing package manager (`sudo apt install gh`, `sudo dnf install gh`, or
  `sudo pacman -S github-cli`). If `sudo` cannot prompt for a password, give the official
  instructions (https://github.com/cli/cli/blob/trunk/docs/install_linux.md).

Verify with `gh --version` afterwards. If installing fails or the user declines, keep going with
the draft fallback in step 7.

If `gh auth status --hostname github.com` succeeds, skip login.

If not logged in, sign in through GitHub's device flow without making the user use a terminal:

1. Start this in a background shell so it can keep waiting while the user authorizes:
   `gh auth login --web --hostname github.com --git-protocol https --skip-ssh-key`
   It works without a TTY and prints `one-time code: XXXX-XXXX` and
   `https://github.com/login/device`.
2. Show the link and the code prominently in chat. Ask the user to open the link, sign in to
   GitHub and approve the code, then tell you when it is done.
3. Keep the login process running meanwhile, or re-check after the user confirms. Verify with
   `gh auth status --hostname github.com`; repeat if it is still not logged in.

Never ask for a token in chat, never use `gh auth login --with-token`, and never print or read the
stored token (`--show-token`).

## 4. Check for duplicates

After `gh` works, search the tracker:

```bash
gh issue list --repo openvetta/open-vetta --state open --search "<key terms>" --limit 10 --json number,title,url
```

Show any similar open issues with their links. If one already describes the problem, ask the user
whether to add context there instead of opening another issue.

## 5. Draft the issue

Use a concise title starting with `[Bug]: ` and this body, matching the repository's bug report
template. Write in the language the user writes in; omit optional sections that do not apply.

```markdown
## What happened?

...

## Steps to reproduce

1. ...
2. ...

## Expected behavior

...

## Open Vetta version

...

## How did you install it?

...

## Platform

...

## Logs (optional)

...

## Additional context

...
```

Do not include a diagnostics bundle or attach files automatically in this version. If logs help,
include only the excerpt the user provided or approved after checking it for secrets and private
data. If the user asks about diagnostics, mention they can export one from Settings → General →
Export diagnostics if a maintainer requests it later.

## 6. Confirm and submit

Show the complete title and body to the user and get explicit confirmation before posting.

Write the body to a temporary file outside the user's project, then submit:

```bash
gh issue create --repo openvetta/open-vetta --title "[Bug]: <summary>" --body-file <temp-file> --label bug
```

- Always pass `--repo openvetta/open-vetta`. Never omit it: if the working directory is a git
  repository, `gh` would otherwise create the issue in that repository.
- If `--label bug` is rejected because the user's account cannot set labels on the repository,
  retry once without `--label`.
- Remove the temporary file afterwards and reply with the issue URL that `gh` returns.

## 7. Fallback and errors

If `gh` cannot be installed or authenticated, or submission fails, explain the real error briefly
and give the user the complete draft plus the prefilled form link:
https://github.com/openvetta/open-vetta/issues/new?template=bug-report.yml
Ask them to paste the draft there. Never invent an issue URL or claim the issue was submitted
without one returned by `gh`.

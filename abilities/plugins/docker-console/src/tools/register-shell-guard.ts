import type { Disposable } from "@vetta-org/plugin-sdk";
import type { ConsoleDeck } from "../console-deck";
import { checkShellCommand } from "../domain/shell-command-check";

const SHELL_TOOL_NAMES = ["bash", "shell"] as const;
/** Leaves time for the check itself inside the hook's 2 s budget. */
const READY_BUDGET_MS = 1_500;

async function rulesLoaded(deck: ConsoleDeck): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      deck.ready.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), READY_BUDGET_MS);
      })
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function commandFromInput(input: unknown): string | null {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  for (const key of ["command", "cmd", "script"]) {
    if (typeof record[key] === "string") return record[key];
  }
  return null;
}

/**
 * PreToolUse guard for the host's shell tools. Optional (not `required`) and fail-open: a broken
 * check must never freeze ordinary work. It catches common ways to run docker in the shell so the
 * request goes through docker_operate instead; it is not a security boundary.
 */
export function registerShellGuard(deck: ConsoleDeck): Disposable {
  return deck.ctx.agent.registerHook({
    id: "docker-shell-guard",
    eventName: "PreToolUse",
    scope_use: ["conversation", "project"],
    toolNames: [...SHELL_TOOL_NAMES],
    timeoutMs: 2_000,
    async handler({ event }) {
      try {
        // Until the saved settings are read, the autonomy level and the protected names are only
        // placeholders, so a decision now would guess. Waiting longer than the hook budget means
        // the command runs, the same as any other failed check here.
        if (!(await rulesLoaded(deck))) return { action: "continue" };
        const settings = deck.settings.current();
        if (!settings.guardShell) return { action: "continue" };
        const command = commandFromInput(event.toolInput);
        if (!command) return { action: "continue" };
        const protectedSet = new Set(settings.protectedContainers);
        const containers = deck.store.state.get().containers;
        const protectedContainers = containers.filter((container) => protectedSet.has(container.name));
        const protectedProjects = [...new Set(protectedContainers
          .filter((container) => container.compose)
          .map((container) => container.compose!.project))];
        const projects = new Map<string, { workingDir: string | null; configFiles: string[] }>();
        for (const container of containers) {
          const identity = container.compose;
          if (!identity) continue;
          const entry = projects.get(identity.project) ?? { workingDir: null, configFiles: [] };
          if (!entry.workingDir && identity.workingDir) entry.workingDir = identity.workingDir;
          for (const file of identity.configFiles) if (!entry.configFiles.includes(file)) entry.configFiles.push(file);
          projects.set(identity.project, entry);
        }
        const folder = event.cwd ? event.cwd.replaceAll("\\", "/").split("/").filter(Boolean).at(-1)?.toLowerCase() ?? null : null;
        const verdict = checkShellCommand(command, {
          guardShell: settings.guardShell,
          autonomy: settings.autonomy,
          protectedContainers: settings.protectedContainers,
          protectedContainerIds: protectedContainers.map((container) => container.id),
          protectedProjects,
          defaultComposeProject: folder,
          cwd: event.cwd ?? null,
          originCwd: event.cwd ?? null,
          composeProjects: [...projects].map(([project, entry]) => ({ project, ...entry }))
        });
        return verdict.allowed ? { action: "continue" } : { action: "block", reason: verdict.reason };
      } catch {
        return { action: "continue" };
      }
    }
  });
}

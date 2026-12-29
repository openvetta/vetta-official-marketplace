import type { AutonomyLevel } from "./console-settings";

/**
 * Best-effort check that stops agents from bypassing the operation gate through the plain shell.
 * It is a guard against mistakes, not a security boundary: aliases, variables, generated scripts
 * and shell builtins can still reach docker. Do not rely on it for protection.
 */
export interface ShellGuardContext {
  guardShell: boolean;
  autonomy: AutonomyLevel;
  protectedContainers: readonly string[];
  /** Full ids of the protected containers, so writes by id or id prefix are caught too. */
  protectedContainerIds?: readonly string[];
  /** Compose projects that contain at least one protected container. */
  protectedProjects?: readonly string[];
  /** Project name Compose would use for the session folder when no known working directory matches. */
  defaultComposeProject?: string | null;
  /** Conversation folder, matched against known Compose working directories first. */
  cwd?: string | null;
  /** Known Compose projects, their working directories and compose files. */
  composeProjects?: ReadonlyArray<{ project: string; workingDir: string | null; configFiles?: readonly string[] }>;
  /** Set while following a `cd` whose destination cannot be told, so no project can be inferred from the folder. */
  folderUncertain?: boolean;
  /** Folder the conversation started in; once the shell moves elsewhere, that folder names the project instead. */
  originCwd?: string | null;
}

export type ShellGuardVerdict = { allowed: true } | { allowed: false; reason: string };

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish"]);
const CONTROL_WORDS = new Set(["if", "then", "elif", "else", "do", "while", "until", "!", "{", "}", "fi", "done", "esac"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u;

const GLOBAL_VALUE_FLAGS = new Set([
  "-H", "--host", "-c", "--context", "-l", "--log-level", "--config", "--tlscacert", "--tlscert", "--tlskey",
  "--root", "-r", "--runroot", "--storage-driver", "--storage-opt", "--connection", "--url", "-G", "--group"
]);
const COMPOSE_VALUE_FLAGS = new Set(["-f", "--file", "-p", "--project-name", "--project-directory", "--env-file", "--profile", "--ansi", "--progress", "--parallel"]);
const COMPOSE_READ_ACTIONS = new Set(["ps", "logs", "config", "ls", "images", "top", "port", "events", "version", "help", "attach"]);
const COMPOSE_WRITE_ACTIONS = new Set([
  "up", "down", "start", "stop", "restart", "pause", "unpause", "build", "pull", "push", "create", "run", "exec", "cp", "kill", "rm", "scale", "watch"
]);
const COMPOSE_DELETE_ACTIONS = new Set(["down", "rm"]);
const DOCKER_GROUPS = new Set(["container", "image", "volume", "network", "system", "builder", "buildx", "pod", "secret", "config", "node", "service", "stack", "plugin", "manifest"]);
const WRITE_ACTIONS = new Set([
  "start", "stop", "restart", "pause", "unpause", "kill", "run", "create", "exec", "cp", "update", "rename", "commit",
  "build", "bake", "pull", "push", "tag", "load", "import", "scale", "connect", "disconnect", "deploy", "rollback",
  "enable", "disable", "install", "annotate", "promote", "demote"
]);
const DELETE_ACTIONS = new Set(["rm", "rmi", "prune", "remove"]);
const WRAPPER_VALUE_FLAGS: Record<string, Set<string>> = {
  sudo: new Set(["-u", "--user", "-g", "--group", "-h", "--host", "-p", "--prompt", "-C", "--close-from", "-D", "--chdir", "-r", "--role", "-t", "--type"]),
  doas: new Set(["-u", "-C"]),
  env: new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]),
  nice: new Set(["-n", "--adjustment"]),
  ionice: new Set(["-c", "--class", "-n", "--classdata", "-p", "--pid", "-P", "--pgid", "-u", "--uid"]),
  time: new Set(["-f", "--format", "-o", "--output"]),
  stdbuf: new Set(["-i", "--input", "-o", "--output", "-e", "--error"]),
  timeout: new Set(["-s", "--signal", "-k", "--kill-after"]),
  xargs: new Set(["-I", "-i", "-L", "-l", "-n", "-P", "-s", "-E", "-e", "-d", "-a", "--max-args", "--max-procs", "--delimiter", "--replace", "--arg-file", "--max-lines", "--eof"]),
  watch: new Set(["-n", "--interval"])
};
const SIMPLE_WRAPPERS = new Set(["nohup", "command", "exec", "builtin", "setsid", "unbuffer", "chronic", "busybox"]);

/** Options that consume the following token, shared by the action parsers that look for targets. */
const ACTION_VALUE_FLAGS = new Set([
  "-t", "--time", "-s", "--signal", "--memory", "--memory-swap", "--cpus", "--cpu-shares", "--cpu-period",
  "--cpu-rt-period", "--cpu-rt-runtime", "--restart", "--pids-limit", "--kernel-memory", "--memory-reservation",
  "--memory-swappiness", "-m", "-e", "--env", "--env-file", "--volume", "--publish", "--name",
  "--network", "--net", "-w", "--workdir", "-u", "--user", "--label", "--filter", "--format", "--tail",
  "--file", "--project-name", "--project-directory", "--timeout", "--scale", "--detach-keys",
  "--stop-signal", "--stop-timeout", "--entrypoint", "--label-file", "--security-opt", "--cap-add", "--cap-drop",
  "--device", "--gpus", "--runtime", "--shm-size", "--ulimit", "--add-host", "--dns", "--ip"
]);
const TARGET_REQUIRED_ACTIONS = new Set(["start", "stop", "restart", "kill", "pause", "unpause", "update", "exec"]);

function folderMatches(folder: string, workingDir: string | null): boolean {
  if (!workingDir) return false;
  const left = folder.replaceAll("\\", "/").replace(/\/+$/u, "");
  const right = workingDir.replaceAll("\\", "/").replace(/\/+$/u, "");
  if (!left || !right) return false;
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

const WINDOWS_DRIVE = /^[A-Za-z]:/u;

/** A path with forward slashes and a lower-case drive letter, so the same folder always compares equal. */
function comparablePath(value: string): string {
  const text = value.replaceAll("\\", "/").replace(/\/+$/u, "");
  return WINDOWS_DRIVE.test(text) ? text.toLowerCase() : text;
}

/** `path` is `folder` itself or inside it. */
function pathWithin(path: string, folder: string): boolean {
  if (path === folder) return true;
  return path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
}

function folderOf(path: string): string {
  const text = path.replaceAll("\\", "/");
  const cut = text.lastIndexOf("/");
  return cut <= 0 ? "/" : text.slice(0, cut);
}

/**
 * `value` resolved under `cwd`: `.` and `..` applied, forward slashes. Browsers have no `node:path`,
 * so this is a small pure stand-in. Returns null when a relative path has no folder to resolve against.
 */
function resolvePath(cwd: string | null, value: string): string | null {
  const text = value.replaceAll("\\", "/").trim();
  if (!text) return null;
  let prefix = "";
  let rest = text;
  if (WINDOWS_DRIVE.test(text)) {
    prefix = text.slice(0, 2).toLowerCase();
    rest = text.slice(2);
  } else if (!text.startsWith("/")) {
    const base = (cwd ?? "").replaceAll("\\", "/").trim();
    if (!base) return null;
    if (WINDOWS_DRIVE.test(base)) prefix = base.slice(0, 2).toLowerCase();
    rest = `${WINDOWS_DRIVE.test(base) ? base.slice(2) : base}/${text}`;
  }
  const segments: string[] = [];
  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  const body = segments.join("/");
  if (prefix) return body ? `${prefix}/${body}` : `${prefix}/`;
  return `/${body}`.replace(/\/+$/u, "") || "/";
}

interface KnownComposeProject {
  project: string;
  workingDir: string | null;
  configFiles: string[];
}

/** Known projects with their paths resolved, so a relative `-f` can be compared with them. */
function knownComposeProjects(context: ShellGuardContext): KnownComposeProject[] {
  return (context.composeProjects ?? []).map((entry) => ({
    project: entry.project,
    workingDir: entry.workingDir ? resolvePath(null, entry.workingDir) ?? entry.workingDir : null,
    configFiles: (entry.configFiles ?? []).map((file) => resolvePath(null, file) ?? file)
  }));
}

/** The known project a resolved path belongs to, matched by file and folder before any folder name. */
function projectForPath(path: string, known: readonly KnownComposeProject[]): string | null {
  const key = comparablePath(path);
  for (const entry of known) {
    if (entry.configFiles.some((file) => comparablePath(file) === key)) return entry.project;
    if (entry.workingDir && comparablePath(entry.workingDir) === key) return entry.project;
  }
  // A compose file under a project folder normally belongs to it; a nested `name:` cannot be read here.
  let closest: { project: string; length: number } | null = null;
  for (const entry of known) {
    if (!entry.workingDir) continue;
    const folder = comparablePath(entry.workingDir);
    if (!pathWithin(key, folder)) continue;
    if (!closest || folder.length > closest.length) closest = { project: entry.project, length: folder.length };
  }
  return closest?.project ?? null;
}

/** The folder name of a path, for the last-resort guess when no known project matches. */
function folderLabel(path: string): string | null {
  const name = baseName(path);
  return name && name !== "." && name !== ".." ? name : null;
}

/**
 * Project names a Compose command could act on. An explicit `-p` wins; otherwise the paths given with
 * `-f` and `--project-directory` are resolved against the conversation folder and matched to known
 * projects before their folder names are used. Every `-f` counts, because all of them are merged.
 */
function composeProjectCandidates(projectDirectory: string | null, configFiles: readonly string[], context: ShellGuardContext): string[] {
  const known = knownComposeProjects(context);
  const names: string[] = [];
  const add = (name: string | null): void => {
    if (name && !names.includes(name)) names.push(name);
  };
  const directory = projectDirectory ? resolvePath(context.cwd ?? null, projectDirectory) : null;
  if (directory) add(projectForPath(directory, known) ?? folderLabel(directory));
  for (const file of configFiles) {
    const resolved = resolvePath(context.cwd ?? null, file);
    if (!resolved) {
      // A bare file name stays with the conversation folder's project, which the default lookup covers.
      if (/[\\/]/u.test(file)) add(folderLabel(file.replaceAll("\\", "/").replace(/\/[^/]*$/u, "")));
      continue;
    }
    const folder = folderOf(resolved);
    add(projectForPath(resolved, known) ?? projectForPath(folder, known) ?? folderLabel(folder));
  }
  if (names.length === 0) add(resolveDefaultComposeProject(context));
  return names;
}

function resolveDefaultComposeProject(context: ShellGuardContext): string | null {
  // After `cd` to a variable or `-` the conversation folder no longer says which project is in front.
  if (context.folderUncertain) return null;
  const cwd = context.cwd;
  if (cwd && context.composeProjects?.length) {
    const matches = context.composeProjects
      .filter((entry): entry is { project: string; workingDir: string } => Boolean(entry.workingDir) && folderMatches(cwd, entry.workingDir))
      .sort((left, right) => right.workingDir.length - left.workingDir.length);
    if (matches.length > 0) return matches[0]!.project;
  }
  // Compose names a project after the folder it runs in, so a folder reached with `cd` beats the conversation folder.
  if (cwd && context.originCwd && comparablePath(cwd) !== comparablePath(context.originCwd)) return folderLabel(cwd);
  return context.defaultComposeProject ?? null;
}

const SUBSTITUTION_MARKER = "__VETTA_CMDSUBST__";

function isDynamicToken(token: string): boolean {
  return token.includes(SUBSTITUTION_MARKER) || /^[$*?[]/u.test(token) || token.includes("${");
}

/** Positional arguments after the action, skipping flags and their values. */
function positionalTokens(tokens: string[]): string[] {
  const result: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token === "--") {
      for (let cursor = index + 1; cursor < tokens.length; cursor += 1) result.push(tokens[cursor]!);
      break;
    }
    if (token.startsWith("-")) {
      if (!token.includes("=") && ACTION_VALUE_FLAGS.has(token)) index += 1;
      continue;
    }
    result.push(token);
  }
  return result;
}

/** `--help` only counts when it comes before the first positional argument. */
function helpBeforePositional(tokens: string[]): boolean {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token === "--") return false;
    if (token === "--help") return true;
    if (token.startsWith("-")) {
      if (!token.includes("=") && ACTION_VALUE_FLAGS.has(token)) index += 1;
      continue;
    }
    return false;
  }
  return false;
}

function hasProtectedContainers(context: ShellGuardContext): boolean {
  return context.protectedContainers.length > 0 || (context.protectedContainerIds?.length ?? 0) > 0;
}

function baseName(value: string): string {
  const cleaned = value.replaceAll("\\", "/");
  const base = cleaned.slice(cleaned.lastIndexOf("/") + 1);
  return base.replace(/\.exe$/iu, "").toLowerCase();
}

/** Delimiter of an unquoted heredoc started on this line, if any. */
function heredocDelimiter(line: string): string | null {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quote) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char !== "<") continue;
    if (line[index + 1] !== "<") continue;
    if (line[index + 2] === "<") {
      index += 2;
      continue;
    }
    let cursor = index + 2;
    if (line[cursor] === "-") cursor += 1;
    while (cursor < line.length && /\s/u.test(line[cursor]!)) cursor += 1;
    const rest = line.slice(cursor);
    const match = /^(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/u.exec(rest);
    return match?.[2] ?? null;
  }
  return null;
}

/** Remove heredoc bodies so text being written to a file is not read as commands. */
function stripHeredocs(command: string): string {
  const lines = command.split("\n");
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    kept.push(line);
    const delimiter = heredocDelimiter(line);
    if (!delimiter) continue;
    let cursor = index + 1;
    while (cursor < lines.length && lines[cursor]!.trim() !== delimiter) cursor += 1;
    index = cursor;
  }
  return kept.join("\n");
}

/** One command between shell operators, with the chain of parenthesis groups around it. */
interface ShellSegment {
  text: string;
  /** Group ids from the top level outwards; the last one is the group the segment runs in. */
  chain: readonly number[];
}

/** Split on unquoted shell operators, keeping quotes so tokens can still be read. */
function splitSegments(command: string): ShellSegment[] {
  const segments: ShellSegment[] = [];
  let current = "";
  const groups: number[] = [0];
  let nextGroup = 1;
  let quote: "'" | '"' | null = null;
  const push = (): void => {
    const text = current.trim();
    if (text) segments.push({ text, chain: [...groups] });
    current = "";
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote) {
      current += char;
      if (char === "\\" && quote === '"' && index + 1 < command.length) current += command[++index]!;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === "\\" && index + 1 < command.length) {
      current += char + command[++index]!;
      continue;
    }
    if (char === "#" && (index === 0 || /\s/u.test(command[index - 1]!))) {
      while (index + 1 < command.length && command[index + 1] !== "\n") index += 1;
      continue;
    }
    if (char === "&" && (current.endsWith(">") || command[index + 1] === ">")) {
      current += char;
      continue;
    }
    if (char === "\n" || char === ";" || char === "&" || char === "|" || char === "(" || char === ")") {
      push();
      if (char === "(") groups.push(nextGroup++);
      else if (char === ")") groups.pop();
      else if ((char === "&" || char === "|") && (command[index + 1] === char || command[index + 1] === "&")) index += 1;
      if (groups.length === 0) groups.push(0);
      continue;
    }
    current += char;
  }
  push();
  return segments;
}

function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let started = false;
  for (let index = 0; index < segment.length; index += 1) {
    const char = segment[index]!;
    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (quote === '"' && char === "\\" && index + 1 < segment.length) {
        current += segment[++index]!;
      } else {
        current += char;
      }
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === "\\" && index + 1 < segment.length) {
      current += segment[++index]!;
      started = true;
      continue;
    }
    if (/\s/u.test(char)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
}

/** Command substitutions and backticks run as commands even inside double quotes. */
function extractSubstitutions(command: string): { inner: string[]; stripped: string } {
  const inner: string[] = [];
  let stripped = "";
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote === "'") {
      stripped += char;
      if (char === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (char === '"') {
        quote = null;
        stripped += char;
        continue;
      }
      if (char === "\\" && index + 1 < command.length) {
        stripped += char + command[++index]!;
        continue;
      }
      if (char === "$" && command[index + 1] === "(") {
        const end = matchingParen(command, index + 1);
        if (end > 0) {
          inner.push(command.slice(index + 2, end));
          index = end;
          stripped += ` ${SUBSTITUTION_MARKER} `;
          continue;
        }
      }
      if (char === "`") {
        const end = command.indexOf("`", index + 1);
        if (end > 0) {
          inner.push(command.slice(index + 1, end));
          index = end;
          stripped += ` ${SUBSTITUTION_MARKER} `;
          continue;
        }
      }
      stripped += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      stripped += char;
      continue;
    }
    if (char === "\\" && index + 1 < command.length) {
      stripped += char + command[++index]!;
      continue;
    }
    if (char === "$" && command[index + 1] === "(") {
      const end = matchingParen(command, index + 1);
      if (end > 0) {
        inner.push(command.slice(index + 2, end));
        index = end;
        stripped += ` ${SUBSTITUTION_MARKER} `;
        continue;
      }
    }
    if (char === "`") {
      const end = command.indexOf("`", index + 1);
      if (end > 0) {
        inner.push(command.slice(index + 1, end));
        index = end;
        stripped += ` ${SUBSTITUTION_MARKER} `;
        continue;
      }
    }
    stripped += char;
  }
  return { inner, stripped };
}

function matchingParen(command: string, openIndex: number): number {
  let depth = 0;
  let quote: "'" | '"' | null = null;
  for (let index = openIndex; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function blockReason(_context: ShellGuardContext, detail: string): string {
  return `Blocked by the Docker plugin shell guard: ${detail} Use the docker_operate tool instead so the request is recorded and the user can approve it. Do not retry or work around this guard.`;
}

function checkCompose(tokens: string[], context: ShellGuardContext, prefix: string): string | null {
  let index = 0;
  let project: string | null = null;
  let projectDirectory: string | null = null;
  const configFiles: string[] = [];
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token === "--") {
      index += 1;
      break;
    }
    if (!token.startsWith("-")) break;
    if (token === "-p" || token === "--project-name") {
      project = tokens[index + 1] ?? null;
      index += 2;
      continue;
    }
    if (token.startsWith("--project-name=")) {
      project = token.slice("--project-name=".length);
      index += 1;
      continue;
    }
    if (token === "--project-directory") {
      projectDirectory = tokens[index + 1] ?? null;
      index += 2;
      continue;
    }
    if (token.startsWith("--project-directory=")) {
      projectDirectory = token.slice("--project-directory=".length);
      index += 1;
      continue;
    }
    if (token === "-f" || token === "--file") {
      const file = tokens[index + 1];
      if (file) configFiles.push(file);
      index += 2;
      continue;
    }
    if (token.startsWith("--file=")) {
      configFiles.push(token.slice("--file=".length));
      index += 1;
      continue;
    }
    if (COMPOSE_VALUE_FLAGS.has(token)) {
      index += 2;
      continue;
    }
    index += 1;
  }
  const action = tokens[index];
  if (!action) return null;
  if (helpBeforePositional(tokens.slice(index + 1))) return null;
  if (COMPOSE_READ_ACTIONS.has(action) || !COMPOSE_WRITE_ACTIONS.has(action)) return null;

  const label = `${prefix} ${action}`;
  if (context.autonomy === "observe") return blockReason(context, `Docker is in observe-only mode, so agents may not run "${label}".`);
  if (COMPOSE_DELETE_ACTIONS.has(action)) return blockReason(context, `"${label}" deletes containers or networks.`);

  // A relative -f or --project-directory is resolved first, because its folder name alone can be ".", ".." or a subfolder of the real project.
  const candidates = project ? [project] : composeProjectCandidates(projectDirectory, configFiles, context);
  const protectedProjects = new Set((context.protectedProjects ?? []).map((name) => name.toLowerCase()));
  const hit = candidates.find((name) => protectedProjects.has(name.toLowerCase()));
  if (hit) return blockReason(context, `the Compose project "${hit}" contains a protected container.`);
  if (candidates.length === 0 && context.folderUncertain && hasProtectedContainers(context)) {
    return blockReason(context, `the folder after "cd" cannot be determined, so "${label}" might touch a protected Compose project. Name the project with -p.`);
  }
  return null;
}

/** The mount value at `index`: `-v X`, `-v=X`, `-vX`, `--volume…` and `--mount…` in all their spellings. */
function mountSpec(tokens: string[], index: number): string | null {
  const token = tokens[index]!;
  const lower = token.toLowerCase();
  for (const flag of ["--volume", "--mount", "-v"]) {
    if (lower === flag) return tokens[index + 1] ?? null;
    if (lower.startsWith(`${flag}=`)) return token.slice(flag.length + 1);
  }
  // A short flag takes the rest of its token as the value: `-v/:/host`.
  if (lower.startsWith("-v") && !lower.startsWith("--") && token.length > 2) {
    const rest = token.slice(2);
    return rest.startsWith("=") ? rest.slice(1) : rest;
  }
  return null;
}

/** Whether a mount value puts the host root filesystem inside the container. */
function mountRootSource(spec: string): boolean {
  if (/(?:^|,)(?:source|src)=/iu.test(spec)) {
    for (const field of spec.split(",")) {
      const equals = field.indexOf("=");
      if (equals < 0) continue;
      const key = field.slice(0, equals).trim().toLowerCase();
      if (key !== "source" && key !== "src") continue;
      if (resolvePath(null, field.slice(equals + 1).trim()) === "/") return true;
    }
    return false;
  }
  // `[source:]destination[:mode]`; a Windows drive letter is not the host root.
  const colon = spec.indexOf(":");
  if (colon <= 0) return false;
  return resolvePath(null, spec.slice(0, colon).trim()) === "/";
}

function dangerousRunUsage(tokens: string[]): string | null {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const lower = token.toLowerCase();
    if (lower === "--privileged" || lower.startsWith("--privileged=")) return "privileged mode";
    if (lower === "--pid=host" || (lower === "--pid" && tokens[index + 1]?.toLowerCase() === "host")) return "host PID namespace";
    if (lower.includes("docker.sock")) return "the Docker socket";
    const spec = mountSpec(tokens, index);
    if (spec !== null && mountRootSource(spec)) return "the host root filesystem";
  }
  return null;
}

const CONTAINER_SHARING_FLAGS = new Set(["--pid", "--ipc", "--network", "--net", "--volumes-from"]);

/** The protected container a single name or id prefix refers to. */
function protectedMatch(reference: string, context: ShellGuardContext): string | null {
  if (context.protectedContainers.includes(reference)) return reference;
  const lower = reference.toLowerCase();
  if (!/^[0-9a-f]{4,}$/u.test(lower)) return null;
  const ids = (context.protectedContainerIds ?? []).map((id) => id.toLowerCase());
  return ids.some((id) => id === lower || id.startsWith(lower) || lower.startsWith(id)) ? reference : null;
}

/** A protected container named by --pid, --ipc, --network or --volumes-from on run/create. */
function protectedRunReference(tokens: string[], context: ShellGuardContext): string | null {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const equals = token.indexOf("=");
    const flag = (equals > 0 ? token.slice(0, equals) : token).toLowerCase();
    if (!CONTAINER_SHARING_FLAGS.has(flag)) continue;
    const value = equals > 0 ? token.slice(equals + 1) : tokens[index + 1] ?? "";
    const target = value.startsWith("container:") ? value.slice("container:".length) : flag === "--volumes-from" ? value : "";
    const reference = target.replace(/:(?:ro|rw)$/u, "");
    const hit = reference ? protectedMatch(reference, context) : null;
    if (hit) return hit;
  }
  return null;
}

function protectedHit(tokens: string[], context: ShellGuardContext): string | null {
  for (const token of tokens) {
    const candidates = [token];
    const colon = token.indexOf(":");
    if (colon > 0) candidates.push(token.slice(0, colon));
    for (const candidate of candidates) {
      const hit = protectedMatch(candidate, context);
      if (hit) return hit;
    }
  }
  return null;
}

function checkDocker(program: string, tokens: string[], context: ShellGuardContext): string | null {
  if (program === "docker-compose" || program === "podman-compose") return checkCompose(tokens, context, program);
  let index = 1;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token === "--") {
      index += 1;
      break;
    }
    if (!token.startsWith("-")) break;
    if (!token.includes("=") && GLOBAL_VALUE_FLAGS.has(token)) index += 1;
    index += 1;
  }
  const sub = tokens[index];
  if (!sub) return null;
  let rest = tokens.slice(index + 1);
  if (sub === "compose") return checkCompose(rest, context, `${program} compose`);

  let group: string | null = null;
  let action = sub;
  if (DOCKER_GROUPS.has(sub)) {
    group = sub;
    let cursor = 0;
    while (cursor < rest.length && rest[cursor]!.startsWith("-")) {
      if (rest[cursor] === "--") {
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    action = rest[cursor] ?? "";
    rest = rest.slice(cursor + 1);
    if (!action) return null;
  }

  if (helpBeforePositional(rest)) return null;
  const isDelete = DELETE_ACTIONS.has(action);
  const isWrite = isDelete || WRITE_ACTIONS.has(action);
  if (!isWrite) return null;

  const label = group ? `${program} ${group} ${action}` : `${program} ${action}`;
  if (context.autonomy === "observe") return blockReason(context, `Docker is in observe-only mode, so agents may not run "${label}".`);
  if (isDelete) return blockReason(context, `"${label}" deletes Docker data.`);

  if ((action === "run" || action === "create") && (program === "docker" || program === "podman")) {
    const danger = dangerousRunUsage(rest);
    if (danger) {
      return blockReason(
        context,
        `"${label}" requests ${danger} through the shell. Use docker_operate so the user can review the request. docker_operate cannot request this, so ask the user to run it themselves.`
      );
    }
    const shared = protectedRunReference(rest, context);
    if (shared) return blockReason(context, `container "${shared}" is protected from agent changes.`);
  }

  if (TARGET_REQUIRED_ACTIONS.has(action) && hasProtectedContainers(context)) {
    const target = positionalTokens(rest)[0];
    if (!target || isDynamicToken(target)) {
      return blockReason(context, `"${label}" does not name which container to change, and protected containers exist. Write the container name explicitly.`);
    }
  }

  const hit = protectedHit(rest, context);
  if (hit) return blockReason(context, `container "${hit}" is protected from agent changes.`);
  return null;
}

function checkSegment(tokens: string[], context: ShellGuardContext, depth: number): string | null {
  if (depth > 8) return null;
  let index = 0;
  while (index < tokens.length && (CONTROL_WORDS.has(tokens[index]!) || ASSIGNMENT.test(tokens[index]!))) index += 1;
  tokens = tokens.slice(index);

  for (let round = 0; round < 12 && tokens.length > 0; round += 1) {
    const name = baseName(tokens[0]!);
    if (SHELLS.has(name)) {
      const args = tokens.slice(1);
      let cursor = 0;
      while (cursor < args.length) {
        const option = args[cursor]!;
        if (option === "--") {
          cursor += 1;
          break;
        }
        if (option === "-o") {
          cursor += 2;
          continue;
        }
        if (option.startsWith("-") && !option.startsWith("--") && option.slice(1).includes("c")) {
          const inner = args[cursor + 1];
          return inner ? checkCommand(inner, context, depth + 1) : null;
        }
        if (!option.startsWith("-") || option === "-") break;
        cursor += 1;
      }
      return null;
    }
    if (name === "eval") {
      const inner = tokens.slice(1).join(" ");
      return inner ? checkCommand(inner, context, depth + 1) : null;
    }
    if (name === "su") {
      const args = tokens.slice(1);
      const flag = args.findIndex((arg) => arg === "-c" || arg === "--command");
      const inner = flag >= 0 ? args[flag + 1] : undefined;
      return inner ? checkCommand(inner, context, depth + 1) : null;
    }
    if (name === "watch") {
      const args = tokens.slice(1);
      let cursor = 0;
      while (cursor < args.length && args[cursor]!.startsWith("-")) {
        const flag = args[cursor]!;
        if (flag === "--") {
          cursor += 1;
          break;
        }
        cursor += WRAPPER_VALUE_FLAGS.watch?.has(flag) ? 2 : 1;
      }
      const inner = args.slice(cursor).join(" ");
      return inner ? checkCommand(inner, context, depth + 1) : null;
    }
    if (SIMPLE_WRAPPERS.has(name) || name === "sudo" || name === "doas" || name === "env" || name === "nice" || name === "ionice" || name === "time" || name === "stdbuf" || name === "timeout" || name === "xargs") {
      const args = tokens.slice(1);
      let cursor = 0;
      const valueFlags = WRAPPER_VALUE_FLAGS[name];
      if (name === "command" && args.some((arg) => arg === "-v" || arg === "-V")) return null;
      while (cursor < args.length) {
        const arg = args[cursor]!;
        if (arg === "--") {
          cursor += 1;
          break;
        }
        if (arg.startsWith("-")) {
          cursor += valueFlags?.has(arg) ? 2 : 1;
          continue;
        }
        if ((name === "env" || name === "sudo" || name === "doas") && ASSIGNMENT.test(arg)) {
          cursor += 1;
          continue;
        }
        break;
      }
      if (name === "timeout") cursor += 1; // Duration before the command.
      tokens = args.slice(cursor);
      while (tokens.length > 0 && (CONTROL_WORDS.has(tokens[0]!) || ASSIGNMENT.test(tokens[0]!))) tokens = tokens.slice(1);
      continue;
    }
    break;
  }

  if (tokens.length === 0) return null;
  const program = baseName(tokens[0]!);
  if (program === "docker" || program === "podman") return checkDocker(program, tokens, context);
  if (program === "docker-compose" || program === "podman-compose") return checkCompose(tokens.slice(1), context, program);
  return null;
}

/**
 * Where a plain `cd` or `pushd` moves the shell: an absolute folder, null when the destination cannot
 * be told, or undefined when the segment does not change folders.
 */
function cdDestination(tokens: string[], folder: string | null): string | null | undefined {
  let index = 0;
  while (index < tokens.length && (CONTROL_WORDS.has(tokens[index]!) || ASSIGNMENT.test(tokens[index]!))) index += 1;
  const program = tokens[index];
  if (program !== "cd" && program !== "pushd") return undefined;
  let argument: string | undefined;
  for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
    const token = tokens[cursor]!;
    if (token === "--") continue;
    if (token.startsWith("-") && token.length > 1 && token !== "-") continue;
    argument = token;
    break;
  }
  if (!argument || argument === "-" || argument.startsWith("~") || isDynamicToken(argument)) return null;
  return resolvePath(folder, argument);
}

function checkCommand(command: string, context: ShellGuardContext, depth: number): string | null {
  if (depth > 8) return null;
  const { inner, stripped } = extractSubstitutions(stripHeredocs(command));
  for (const part of inner) {
    const blocked = checkCommand(part, context, depth + 1);
    if (blocked) return blocked;
  }
  // A `cd` changes the folder the following commands run in; each parenthesis group starts from the
  // folder outside it and keeps its own `cd` to itself.
  const states = new Map<number, { cwd: string | null; uncertain: boolean }>();
  const start = { cwd: context.cwd ?? null, uncertain: context.folderUncertain ?? false };
  // Build every enclosing group from the outside in, so a group with no command of its own still passes the folder on.
  const stateFor = (chain: readonly number[]): { cwd: string | null; uncertain: boolean } => {
    let outer = start;
    for (const scope of chain) {
      let state = states.get(scope);
      if (!state) {
        state = { ...outer };
        states.set(scope, state);
      }
      outer = state;
    }
    return outer;
  };
  for (const segment of splitSegments(stripped)) {
    const state = stateFor(segment.chain);
    const tokens = tokenize(segment.text);
    const blocked = checkSegment(tokens, { ...context, cwd: state.cwd, folderUncertain: state.uncertain }, depth);
    if (blocked) return blocked;
    const destination = cdDestination(tokens, state.cwd);
    if (destination !== undefined) {
      state.cwd = destination;
      state.uncertain = destination === null;
    }
  }
  return null;
}

/** Check a shell command line against the current Docker autonomy level and protected containers. */
export function checkShellCommand(command: string, context: ShellGuardContext): ShellGuardVerdict {
  if (!context.guardShell) return { allowed: true };
  if (!command.trim()) return { allowed: true };
  const reason = checkCommand(command, context, 0);
  return reason ? { allowed: false, reason } : { allowed: true };
}

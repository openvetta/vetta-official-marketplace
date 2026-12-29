import type { OperationRecord } from "../../../domain/operation-gate";

const CONTAINER_ACTIONS = new Set(["start", "stop", "restart", "pause", "unpause", "kill"]);
const COMPOSE_ACTIONS = new Set(["start", "stop", "restart", "up", "pull", "build", "down"]);
const COMPOSE_VALUE_FLAGS = new Set(["--project-name", "--project-directory", "--file", "--env-file", "--profile", "--ansi", "--progress"]);

function containerAction(command: string): string | null {
  const action = command.split(/\s+/u)[1] ?? "";
  return CONTAINER_ACTIONS.has(action) ? action : null;
}

/** The Compose subcommand, skipping options that take a value before it. */
export function composeAction(command: string): string | null {
  const tokens = command.split(/\s+/u).slice(2);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.startsWith("-")) {
      if (COMPOSE_VALUE_FLAGS.has(token)) index += 1;
      continue;
    }
    return COMPOSE_ACTIONS.has(token) ? token : null;
  }
  return null;
}

/** `compose up`/`build` run whatever the file contains, so agreeing covers later edits to that file as well. */
export function runsComposeFile(record: Pick<OperationRecord, "kind" | "action">): boolean {
  return record.kind === "compose" && (record.action === "up" || record.action === "build");
}

/** Which i18n phrase describes this operation to a person. */
export function describeOperation(record: Pick<OperationRecord, "kind" | "target" | "command" | "action">): { key: string; params: Record<string, string> } {
  const target = record.target;
  switch (record.kind) {
    case "container": {
      const action = record.action && CONTAINER_ACTIONS.has(record.action) ? record.action : containerAction(record.command);
      return action
        ? { key: `approval.action.container.${action}`, params: { target } }
        : { key: "approval.action.unknown", params: { target } };
    }
    case "compose": {
      const action = record.action && COMPOSE_ACTIONS.has(record.action) ? record.action : composeAction(record.command);
      return action
        ? { key: `approval.action.compose.${action}`, params: { target } }
        : { key: "approval.action.unknown", params: { target } };
    }
    case "prune":
      return { key: `approval.action.prune.${record.action ?? record.target}`, params: { target } };
    case "remove-container":
      return { key: "approval.action.removeContainer", params: { target } };
    case "update-container":
      return { key: "approval.action.updateContainer", params: { target } };
    case "exec":
      return { key: "approval.action.exec", params: { target } };
    case "pull-image":
      return { key: "approval.action.pullImage", params: { target } };
    case "remove-image":
      return { key: "approval.action.removeImage", params: { target } };
    case "remove-volume":
      return { key: "approval.action.removeVolume", params: { target } };
    case "remove-network":
      return { key: "approval.action.removeNetwork", params: { target } };
    case "run":
      return { key: "approval.action.run", params: { target } };
  }
}

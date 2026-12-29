export type DockerFailureKind = "not-installed" | "engine-unreachable" | "permission" | "disabled" | "not-found" | "timeout" | "failed";

/** A failed Docker call. `kind` drives what the interface suggests; `detail` is Docker's own words. */
export class DockerFailure extends Error {
  constructor(readonly kind: DockerFailureKind, readonly detail: string, options?: ErrorOptions) {
    super(detail || kind, options);
    this.name = "DockerFailure";
  }
}

export function failureFromOutput(stderr: string, exitCode: number | null): DockerFailure {
  const detail = stderr.trim();
  if (exitCode === null) return new DockerFailure("timeout", detail);
  if (/permission denied while trying to connect|dial unix .*permission denied/iu.test(detail)) return new DockerFailure("permission", detail);
  if (/cannot connect to the docker daemon|is the docker daemon running|error during connect|failed to initialize|connection refused|no such host|docker\.sock/iu.test(detail)) return new DockerFailure("engine-unreachable", detail);
  if (/no such (container|image|volume|network|object)|not found/iu.test(detail)) return new DockerFailure("not-found", detail);
  return new DockerFailure("failed", detail);
}

export function failureFromError(error: unknown): DockerFailure {
  if (error instanceof DockerFailure) return error;
  const detail = error instanceof Error ? error.message : String(error);
  if (/ENOENT|failed to start/iu.test(detail)) return new DockerFailure("not-installed", detail, { cause: error });
  if (/permission denied: agent\.command|disabled by user|not declared/iu.test(detail)) return new DockerFailure("disabled", detail, { cause: error });
  if (/timed? ?out/iu.test(detail)) return new DockerFailure("timeout", detail, { cause: error });
  return new DockerFailure("failed", detail, { cause: error });
}

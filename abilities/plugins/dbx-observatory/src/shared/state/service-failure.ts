import type { ServiceFailure } from "../../../service/src/contract";

/** Pulls the structured failure out of ObservatoryRequestError or any thrown value. */
export function toServiceFailure(error: unknown): ServiceFailure {
  const candidate = error as { failure?: Partial<ServiceFailure> } | null;
  if (candidate?.failure && typeof candidate.failure.code === "string") {
    return {
      code: candidate.failure.code,
      message: candidate.failure.message ?? "",
      ...(candidate.failure.upstreamCode ? { upstreamCode: candidate.failure.upstreamCode } : {}),
    };
  }
  return {
    code: "unknown",
    message: error instanceof Error ? error.message : String(error),
  };
}

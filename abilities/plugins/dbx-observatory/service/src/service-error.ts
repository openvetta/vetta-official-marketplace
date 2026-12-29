import type { ObservatoryErrorCode, ServiceFailure } from "./contract";

export class ServiceFailureError extends Error {
  readonly code: ObservatoryErrorCode;

  constructor(code: ObservatoryErrorCode, message: string) {
    super(message);
    this.name = "ServiceFailureError";
    this.code = code;
  }

  toFailure(): ServiceFailure {
    return { code: this.code, message: this.message };
  }
}

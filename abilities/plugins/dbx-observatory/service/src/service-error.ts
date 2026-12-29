import type { DbxErrorCode, ServiceFailure } from "./contract";

export class DbxError extends Error {
  readonly code: DbxErrorCode;
  readonly upstreamCode?: string;

  constructor(code: DbxErrorCode, message: string, options: { upstreamCode?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "DbxError";
    this.code = code;
    if (options.upstreamCode) this.upstreamCode = options.upstreamCode;
  }

  toFailure(): ServiceFailure {
    return {
      code: this.code,
      message: this.message,
      ...(this.upstreamCode ? { upstreamCode: this.upstreamCode } : {}),
    };
  }
}

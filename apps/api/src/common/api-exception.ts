import { HttpException, HttpStatus } from "@nestjs/common";
import type { ApiErrorCode } from "@duoverse/contracts";

export class ApiException extends HttpException {
  readonly code: ApiErrorCode;
  readonly retryAfterSeconds?: number;
  readonly fieldErrors?: Record<string, string>;

  constructor(input: {
    status: HttpStatus;
    code: ApiErrorCode;
    message: string;
    retryAfterSeconds?: number;
    fieldErrors?: Record<string, string>;
  }) {
    super(input.message, input.status);
    this.code = input.code;
    this.retryAfterSeconds = input.retryAfterSeconds;
    this.fieldErrors = input.fieldErrors;
  }
}

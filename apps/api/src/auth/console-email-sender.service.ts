import { Inject, Injectable } from "@nestjs/common";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import type { EmailSender } from "./auth.types";

/**
 * Development/test email sender stub.
 * Hard-restricted from production (both here and in EnvSchema) and NEVER logs raw tokens.
 */
@Injectable()
export class ConsoleEmailSenderService implements EmailSender {
  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    private readonly logger: StructuredLoggerService,
  ) {}

  private assertNonProduction(): void {
    if (this.env.NODE_ENV === "production") {
      throw new Error(
        "ConsoleEmailSenderService cannot be used in production. Configure a real email provider.",
      );
    }
  }

  async sendVerificationEmail(_toEmail: string, _token: string): Promise<void> {
    this.assertNonProduction();
    void _toEmail;
    void _token;
    this.logger.info("auth_email_queued", {
      provider: this.env.EMAIL_PROVIDER,
      kind: "email_verification",
    });
  }

  async sendPasswordResetEmail(_toEmail: string, _token: string): Promise<void> {
    this.assertNonProduction();
    void _toEmail;
    void _token;
    this.logger.info("auth_email_queued", {
      provider: this.env.EMAIL_PROVIDER,
      kind: "password_reset",
    });
  }
}

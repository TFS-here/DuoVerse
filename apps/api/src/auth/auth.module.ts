import { Module } from "@nestjs/common";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { AUTH_REPOSITORY, EMAIL_SENDER, RATE_LIMITER, SESSION_REVOCATION_PUBLISHER } from "./auth.constants";
import { AuthController } from "./auth.controller";
import {
  AccountStatusGuard,
  AuthGuard,
  CsrfOriginGuard,
  EmailVerifiedGuard,
  OnboardingCompleteGuard,
  RolesGuard,
  ScopeRestrictionGuard,
} from "./auth.guards";
import { AuthService } from "./auth.service";
import type { EmailSender } from "./auth.types";
import { ConsoleEmailSenderService } from "./console-email-sender.service";
import { PrismaAuthRepository } from "./prisma-auth.repository";
import { RedisRateLimiterService } from "./redis-rate-limiter.service";
import { RedisSessionRevocationPublisher } from "./redis-session-revocation-publisher.service";
import { ResendEmailSenderService } from "./resend-email-sender.service";

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PrismaAuthRepository,
    RedisRateLimiterService,
    ConsoleEmailSenderService,
    ResendEmailSenderService,
    RedisSessionRevocationPublisher,
    CsrfOriginGuard,
    AuthGuard,
    AccountStatusGuard,
    EmailVerifiedGuard,
    OnboardingCompleteGuard,
    RolesGuard,
    ScopeRestrictionGuard,
    { provide: AUTH_REPOSITORY, useExisting: PrismaAuthRepository },
    { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
    {
      provide: EMAIL_SENDER,
      useFactory: (
        env: AppEnv,
        consoleSender: ConsoleEmailSenderService,
        resendSender: ResendEmailSenderService,
      ): EmailSender => (env.EMAIL_PROVIDER === "resend" ? resendSender : consoleSender),
      inject: [APP_ENV, ConsoleEmailSenderService, ResendEmailSenderService],
    },
    { provide: SESSION_REVOCATION_PUBLISHER, useExisting: RedisSessionRevocationPublisher },
  ],
  exports: [
    AuthService,
    AuthGuard,
    AccountStatusGuard,
    EmailVerifiedGuard,
    OnboardingCompleteGuard,
    RolesGuard,
    ScopeRestrictionGuard,
    CsrfOriginGuard,
    AUTH_REPOSITORY,
    SESSION_REVOCATION_PUBLISHER,
  ],
})
export class AuthModule {}

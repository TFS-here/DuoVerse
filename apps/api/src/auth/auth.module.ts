import { Module } from "@nestjs/common";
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
import { ConsoleEmailSenderService } from "./console-email-sender.service";
import { PrismaAuthRepository } from "./prisma-auth.repository";
import { RedisRateLimiterService } from "./redis-rate-limiter.service";
import { RedisSessionRevocationPublisher } from "./redis-session-revocation-publisher.service";

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PrismaAuthRepository,
    RedisRateLimiterService,
    ConsoleEmailSenderService,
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
    { provide: EMAIL_SENDER, useExisting: ConsoleEmailSenderService },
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

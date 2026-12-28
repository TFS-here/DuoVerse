import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { UserRole } from "@duoverse/contracts";
import { ApiException } from "../common/api-exception";
import type { RequestWithId } from "../common/request-id.middleware";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import {
  AUTH_REPOSITORY,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from "./auth.constants";
import type { AuthContext, AuthRepository } from "./auth.types";
import { sha256Hex, verifyBoundCsrfToken } from "./crypto.util";

export interface AuthenticatedRequest extends RequestWithId {
  auth?: AuthContext;
  cookies: Record<string, string | undefined>;
}

export const IS_PUBLIC_KEY = "dv:isPublic";
export const ALLOW_SUSPENDED_KEY = "dv:allowSuspended";
export const REQUIRED_ROLES_KEY = "dv:requiredRoles";
export const REQUIRE_MFA_KEY = "dv:requireMfa";
export const REQUIRED_SCOPE_KEY = "dv:requiredScope";

export type RestrictedFeatureScope = "chat" | "voice";

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const AllowSuspended = () => SetMetadata(ALLOW_SUSPENDED_KEY, true);
export const Roles = (...roles: UserRole[]) => SetMetadata(REQUIRED_ROLES_KEY, roles);
export const RequireMfa = () => SetMetadata(REQUIRE_MFA_KEY, true);
export const RequireScope = (scope: RestrictedFeatureScope) =>
  SetMetadata(REQUIRED_SCOPE_KEY, scope);

/** Reusable server-side UTC scope-restriction check for HTTP guards and repositories. */
export function isScopeRestricted(
  user: { restrictedScope: string | null; restrictedUntil: Date | null },
  scope: RestrictedFeatureScope,
  now = new Date(),
): boolean {
  if (user.restrictedScope === null) return false;
  const active =
    user.restrictedUntil === null || user.restrictedUntil.getTime() > now.getTime();
  if (!active) return false;
  if (user.restrictedScope === "chat_and_voice") return true;
  return user.restrictedScope === scope;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Enforces exact Origin allowlist + constant-time double-submit X-CSRF-Token cookie check
 * on every mutating HTTP request.
 */
@Injectable()
export class CsrfOriginGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;
  private readonly sessionSecret: string;

  constructor(@Inject(APP_ENV) env: AppEnv) {
    this.allowedOrigins = new Set(env.ALLOWED_ORIGINS);
    this.sessionSecret = env.SESSION_SECRET;
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) return true;

    const origin = req.header("origin");
    if (!origin || !this.allowedOrigins.has(origin)) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "ORIGIN_DENIED",
        message: "Request origin is not allowed.",
      });
    }

    const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME];
    const csrfHeader = req.header(CSRF_HEADER_NAME);
    const rawSessionToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (
      !verifyBoundCsrfToken({
        sessionSecret: this.sessionSecret,
        cookieToken: csrfCookie,
        headerToken: csrfHeader,
        rawSessionToken,
      })
    ) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "CSRF_INVALID",
        message: "Invalid or missing CSRF token.",
      });
    }

    return true;
  }
}

/**
 * Server-authoritative session validation guard.
 * Reads opaque HttpOnly session cookie, hashes with SHA-256, checks active DB session.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH_REPOSITORY) private readonly repo: AuthRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawCookie = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawCookie) {
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      });
    }

    const authCtx = await this.repo.findActiveSessionByTokenHash(sha256Hex(rawCookie), new Date());
    if (!authCtx) {
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "UNAUTHENTICATED",
        message: "Session expired or revoked.",
      });
    }

    req.auth = authCtx;
    return true;
  }
}

/** Blocks suspended accounts from protected player endpoints unless @AllowSuspended(). */
@Injectable()
export class AccountStatusGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowSuspended = this.reflector.getAllAndOverride<boolean>(ALLOW_SUSPENDED_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowSuspended) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.auth?.user;
    if (!user) return true;

    const now = Date.now();
    const isSuspended =
      user.suspendedAt !== null &&
      (user.suspendedUntil === null || user.suspendedUntil.getTime() > now);

    if (isSuspended) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "ACCOUNT_SUSPENDED",
        message: "Your account is currently suspended.",
      });
    }
    return true;
  }
}

/** Gates messaging, voice, rooms, and friend requests behind server-verified email status. */
@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.auth?.user;
    if (!user || user.emailVerifiedAt === null) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "EMAIL_UNVERIFIED",
        message: "Verify your email address before using this feature.",
      });
    }
    return true;
  }
}

/** Gates app actions behind completed onboarding nickname setup. */
@Injectable()
export class OnboardingCompleteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.auth?.user;
    if (!user || user.onboardingCompletedAt === null) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "Complete nickname onboarding to continue.",
      });
    }
    return true;
  }
}

/**
 * RBAC foundation for moderator/admin endpoints.
 * Enforces mandatory session-level MFA verification (`mfaVerifiedAt`) whenever @RequireMfa()
 * or privileged roles (`moderator`, `admin`) are requested.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(REQUIRED_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requireMfa = this.reflector.getAllAndOverride<boolean>(REQUIRE_MFA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = req.auth;
    if (!auth || !requiredRoles.includes(auth.user.role)) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "You do not have permission to perform this action.",
      });
    }

    const needsMfa =
      Boolean(requireMfa) ||
      requiredRoles.includes("admin") ||
      requiredRoles.includes("moderator");

    if (needsMfa && !auth.session.mfaVerifiedAt) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "MFA_REQUIRED",
        message: "Multi-factor authentication is required for this action.",
      });
    }

    return true;
  }
}

/**
 * Blocks users with active `chat`, `voice`, or `chat_and_voice` moderation restrictions
 * from accessing endpoints tagged with `@RequireScope("chat" | "voice")`.
 */
@Injectable()
export class ScopeRestrictionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const scope = this.reflector.getAllAndOverride<RestrictedFeatureScope | undefined>(
      REQUIRED_SCOPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!scope) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.auth?.user;
    if (!user) return true;

    if (isScopeRestricted(user, scope, new Date())) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: scope === "chat" ? "CHAT_RESTRICTED" : "VOICE_RESTRICTED",
        message:
          scope === "chat"
            ? "Messaging is temporarily restricted on your account."
            : "Voice chat is temporarily restricted on your account.",
      });
    }
    return true;
  }
}

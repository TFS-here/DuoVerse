import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import type {
  AccountDeletionDTO,
  AuthSessionResponseDTO,
  AvatarConfigDTO,
  UpdatePasswordRequestDTO,
  CurrentPlayerDTO,
  LoginRequestDTO,
  RegisterRequestDTO,
  ResetPasswordRequestDTO,
  UpdateProfileRequestDTO,
} from "@duoverse/contracts";
import { ApiException } from "../common/api-exception";
import { VoiceRealtimeBridgeService } from "../common/voice-realtime-bridge.service";
import {
  ACCOUNT_DELETION_GRACE_MS,
  AUTH_RATE_LIMITS,
  AUTH_REPOSITORY,
  DEFAULT_AVATAR_CONFIG,
  EMAIL_SENDER,
  EMAIL_VERIFY_TOKEN_TTL_MS,
  PASSWORD_RESET_TOKEN_TTL_MS,
  RATE_LIMITER,
  REAUTH_WINDOW_MS,
  SESSION_REVOCATION_PUBLISHER,
  SESSION_TTL_MS,
} from "./auth.constants";
import type {
  AuthContext,
  AuthRepository,
  AuthUserRecord,
  EmailSender,
  RateLimiter,
  SessionRevocationPublisher,
  UserDataExport,
} from "./auth.types";
import {
  generateOpaqueToken,
  generatePlayerUid,
  hashPassword,
  isEligibleAgeUtc,
  normalizeEmail,
  sha256Hex,
  verifyAgainstDummyHash,
  verifyPassword,
} from "./crypto.util";

export interface RequestMeta {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

const RESERVED_NICKNAMES = new Set([
  "admin",
  "administrator",
  "moderator",
  "mod",
  "duoverse",
  "system",
  "support",
  "staff",
]);

function assertAllowedNickname(raw: string): string {
  const cleaned = raw.trim();
  const normalized = cleaned.toLowerCase().replace(/[\s_.-]+/g, "");
  if (RESERVED_NICKNAMES.has(normalized) || RESERVED_NICKNAMES.has(cleaned.toLowerCase())) {
    throw new ApiException({
      status: HttpStatus.BAD_REQUEST,
      code: "VALIDATION_ERROR",
      message: "That nickname is reserved. Please pick another.",
      fieldErrors: { nickname: "That nickname is reserved. Please pick another." },
    });
  }
  return cleaned;
}

/** Projects user record into public-safe CurrentPlayerDTO (never exposes birthDate/email/hashes). */
export function toCurrentPlayerDto(user: AuthUserRecord, now = new Date()): CurrentPlayerDTO {
  const suspended =
    user.suspendedAt !== null &&
    (user.suspendedUntil === null || user.suspendedUntil.getTime() > now.getTime());

  const restrictionActive =
    user.restrictedScope !== null &&
    (user.restrictedUntil === null || user.restrictedUntil.getTime() > now.getTime());

  const activeRestriction =
    restrictionActive && user.restrictedScope !== null
      ? {
          scope: user.restrictedScope,
          reason: user.restrictionReason ?? "Temporary restriction",
          untilIso: user.restrictedUntil ? user.restrictedUntil.toISOString() : null,
        }
      : null;

  return {
    uid: user.uid,
    nickname: user.nickname ?? "New player",
    avatar: user.avatarJson ?? DEFAULT_AVATAR_CONFIG,
    level: user.level,
    xp: user.xp,
    emailVerified: user.emailVerifiedAt !== null,
    onboardingComplete: user.onboardingCompletedAt !== null,
    suspended,
    restriction: activeRestriction,
    bio: user.bio ?? "",
    coverId: user.coverId ?? "cosmic-orbits",
  };
}

export function toAccountDeletionDto(user: AuthUserRecord): AccountDeletionDTO {
  if (user.deletionRequestedAt && user.deletionScheduledFor) {
    return {
      status: "scheduled_deletion",
      requestedAtIso: user.deletionRequestedAt.toISOString(),
      scheduledForIso: user.deletionScheduledFor.toISOString(),
    };
  }
  return {
    status: "active",
    requestedAtIso: null,
    scheduledForIso: null,
  };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(AUTH_REPOSITORY) private readonly repo: AuthRepository,
    @Inject(RATE_LIMITER) private readonly rateLimiter: RateLimiter,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    @Inject(SESSION_REVOCATION_PUBLISHER)
    private readonly revocationPublisher: SessionRevocationPublisher,
    @Optional() private readonly voiceBridge?: VoiceRealtimeBridgeService,
  ) {}

  private async enforceRateLimit(
    bucket: string,
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<void> {
    const res = await this.rateLimiter.consume(`${bucket}:${key}`, limit, windowSeconds);
    if (!res.allowed) {
      throw new ApiException({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: "RATE_LIMITED",
        message: `Too many attempts. Try again in ${res.retryAfterSeconds} seconds.`,
        retryAfterSeconds: res.retryAfterSeconds,
      });
    }
  }

  private async issueRotatedSession(
    userId: string,
    meta: RequestMeta,
    previousSessionId?: string,
    now = new Date(),
  ): Promise<{ rawSessionToken: string; expiresAt: Date }> {
    if (previousSessionId) {
      await this.repo.revokeSessionById(previousSessionId, now);
    }
    const rawSessionToken = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await this.repo.createSession({
      userId,
      tokenHash: sha256Hex(rawSessionToken),
      expiresAt,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { rawSessionToken, expiresAt };
  }

  issueCsrfToken(): string {
    return generateOpaqueToken();
  }

  async register(
    input: RegisterRequestDTO,
    meta: RequestMeta,
    previousRawSession?: string,
  ): Promise<{ user: CurrentPlayerDTO; emailVerificationSent: boolean; sessionToken: string; expiresAt: Date }> {
    await this.enforceRateLimit(
      "register",
      meta.ipAddress ?? "unknown",
      AUTH_RATE_LIMITS.register.limit,
      AUTH_RATE_LIMITS.register.windowSeconds,
    );

    const now = new Date();
    if (!isEligibleAgeUtc(input.birthDate, now)) {
      await this.repo.recordAuditEvent({
        userId: null,
        eventType: "register_age_rejected",
        outcome: "blocked",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "AGE_NOT_ELIGIBLE",
        message: "We can’t create this account.",
      });
    }

    const email = normalizeEmail(input.email);
    const existing = await this.repo.findUserByEmail(email);
    if (existing) {
      await this.repo.recordAuditEvent({
        userId: existing.id,
        eventType: "register_duplicate",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "EMAIL_ALREADY_USED",
        message: "We couldn’t create an account with that email.",
      });
    }

    const passwordHash = await hashPassword(input.password);
    const rawVerifyToken = generateOpaqueToken();
    const user = await this.repo.createUserWithCredentialAndToken({
      uid: generatePlayerUid(),
      email,
      birthDate: new Date(`${input.birthDate}T00:00:00.000Z`),
      avatarJson: DEFAULT_AVATAR_CONFIG,
      passwordHash,
      verificationTokenHash: sha256Hex(rawVerifyToken),
      verificationExpiresAt: new Date(now.getTime() + EMAIL_VERIFY_TOKEN_TTL_MS),
    });

    let emailVerificationSent = true;
    try {
      await this.emailSender.sendVerificationEmail(email, rawVerifyToken);
    } catch {
      emailVerificationSent = false;
      await this.repo.recordAuditEvent({
        userId: user.id,
        eventType: "register_email_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }

    const previous = previousRawSession
      ? await this.repo.findActiveSessionByTokenHash(sha256Hex(previousRawSession), now)
      : null;

    const { rawSessionToken, expiresAt } = await this.issueRotatedSession(
      user.id,
      meta,
      previous?.session.id,
      now,
    );

    await this.repo.recordAuditEvent({
      userId: user.id,
      eventType: "register_success",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { emailVerificationSent },
    });

    return {
      user: toCurrentPlayerDto(user, now),
      emailVerificationSent,
      sessionToken: rawSessionToken,
      expiresAt,
    };
  }

  async login(
    input: LoginRequestDTO,
    meta: RequestMeta,
    previousRawSession?: string,
  ): Promise<{ user: CurrentPlayerDTO; sessionToken: string; expiresAt: Date }> {
    const email = normalizeEmail(input.email);
    await this.enforceRateLimit(
      "login",
      `${meta.ipAddress ?? "unknown"}:${sha256Hex(email).slice(0, 16)}`,
      AUTH_RATE_LIMITS.login.limit,
      AUTH_RATE_LIMITS.login.windowSeconds,
    );

    const now = new Date();
    const found = await this.repo.findUserByEmail(email);

    if (!found || !found.passwordHash) {
      await verifyAgainstDummyHash(input.password);
      await this.repo.recordAuditEvent({
        userId: null,
        eventType: "login_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "INVALID_CREDENTIALS",
        message: "Incorrect email or password.",
      });
    }

    const passwordOk = await verifyPassword(found.passwordHash, input.password);
    if (!passwordOk) {
      await this.repo.recordAuditEvent({
        userId: found.id,
        eventType: "login_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "INVALID_CREDENTIALS",
        message: "Incorrect email or password.",
      });
    }

    const isSuspended =
      found.suspendedAt !== null &&
      (found.suspendedUntil === null || found.suspendedUntil.getTime() > now.getTime());

    if (isSuspended) {
      await this.repo.recordAuditEvent({
        userId: found.id,
        eventType: "login_suspended_blocked",
        outcome: "blocked",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "ACCOUNT_SUSPENDED",
        message: "Your account is currently suspended.",
      });
    }

    const previous = previousRawSession
      ? await this.repo.findActiveSessionByTokenHash(sha256Hex(previousRawSession), now)
      : null;

    // Session rotation on every successful authentication.
    const { rawSessionToken, expiresAt } = await this.issueRotatedSession(
      found.id,
      meta,
      previous?.session.id,
      now,
    );

    await this.repo.recordAuditEvent({
      userId: found.id,
      eventType: "login_success",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      user: toCurrentPlayerDto(found, now),
      sessionToken: rawSessionToken,
      expiresAt,
    };
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const now = new Date();
    await this.repo.revokeSessionById(auth.session.id, now);
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "logout",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    await this.revocationPublisher.publish({
      uid: auth.user.uid,
      sessionId: auth.session.id,
      reason: "logout",
    });
    this.voiceBridge?.notifyRevocationCommitted();
  }

  async logoutAll(auth: AuthContext, meta: RequestMeta): Promise<{ revokedCount: number }> {
    const now = new Date();
    const revokedCount = await this.repo.revokeAllUserSessions(auth.user.id, now);
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "logout_all",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { revokedCount },
    });
    await this.revocationPublisher.publish({
      uid: auth.user.uid,
      reason: "logout",
    });
    this.voiceBridge?.notifyRevocationCommitted();
    return { revokedCount };
  }

  getMe(auth: AuthContext): AuthSessionResponseDTO {
    return {
      user: toCurrentPlayerDto(auth.user),
      deletion: toAccountDeletionDto(auth.user),
    };
  }

  async resendVerification(auth: AuthContext, meta: RequestMeta): Promise<{ ok: true }> {
    await this.enforceRateLimit(
      "verify_resend",
      auth.user.id,
      AUTH_RATE_LIMITS.verifyResend.limit,
      AUTH_RATE_LIMITS.verifyResend.windowSeconds,
    );

    if (auth.user.emailVerifiedAt !== null) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "ALREADY_VERIFIED",
        message: "Your email is already verified.",
      });
    }

    const now = new Date();
    const rawToken = generateOpaqueToken();
    await this.repo.createEmailVerificationToken({
      userId: auth.user.id,
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(now.getTime() + EMAIL_VERIFY_TOKEN_TTL_MS),
    });
    try {
      await this.emailSender.sendVerificationEmail(auth.user.email, rawToken);
    } catch {
      await this.repo.recordAuditEvent({
        userId: auth.user.id,
        eventType: "email_verification_resend_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: "INTERNAL_ERROR",
        message: "We couldn’t send the verification email right now. Please try again later.",
      });
    }

    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "email_verification_resent",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { ok: true };
  }

  async confirmVerification(rawToken: string, meta: RequestMeta): Promise<{ verified: true }> {
    await this.enforceRateLimit(
      "verify_confirm",
      meta.ipAddress ?? "unknown",
      AUTH_RATE_LIMITS.verifyConfirm.limit,
      AUTH_RATE_LIMITS.verifyConfirm.windowSeconds,
    );

    const userId = await this.repo.consumeEmailVerificationToken(sha256Hex(rawToken), new Date());
    if (!userId) {
      await this.repo.recordAuditEvent({
        userId: null,
        eventType: "email_verification_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "TOKEN_INVALID_OR_EXPIRED",
        message: "This verification link has expired or was already used.",
      });
    }

    await this.repo.recordAuditEvent({
      userId,
      eventType: "email_verified",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { verified: true };
  }

  /** Always returns generic `{ ok: true }` to prevent email enumeration. */
  async requestPasswordReset(rawEmail: string, meta: RequestMeta): Promise<{ ok: true }> {
    const email = normalizeEmail(rawEmail);
    await this.enforceRateLimit(
      "forgot_password",
      `${meta.ipAddress ?? "unknown"}:${sha256Hex(email).slice(0, 16)}`,
      AUTH_RATE_LIMITS.forgotPassword.limit,
      AUTH_RATE_LIMITS.forgotPassword.windowSeconds,
    );

    const found = await this.repo.findUserByEmail(email);
    if (found) {
      const now = new Date();
      const rawToken = generateOpaqueToken();
      await this.repo.createPasswordResetToken({
        userId: found.id,
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(now.getTime() + PASSWORD_RESET_TOKEN_TTL_MS),
      });
      try {
        await this.emailSender.sendPasswordResetEmail(found.email, rawToken);
        await this.repo.recordAuditEvent({
          userId: found.id,
          eventType: "password_reset_requested",
          outcome: "success",
          requestId: meta.requestId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      } catch {
        await this.repo.recordAuditEvent({
          userId: found.id,
          eventType: "password_reset_email_failed",
          outcome: "failure",
          requestId: meta.requestId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      }
    }

    return { ok: true };
  }

  async resetPassword(input: ResetPasswordRequestDTO, meta: RequestMeta): Promise<{ ok: true }> {
    await this.enforceRateLimit(
      "reset_password",
      meta.ipAddress ?? "unknown",
      AUTH_RATE_LIMITS.resetPassword.limit,
      AUTH_RATE_LIMITS.resetPassword.windowSeconds,
    );

    const newPasswordHash = await hashPassword(input.newPassword);
    const userId = await this.repo.consumePasswordResetTokenAndUpdatePassword({
      tokenHash: sha256Hex(input.token),
      newPasswordHash,
      now: new Date(),
    });

    if (!userId) {
      await this.repo.recordAuditEvent({
        userId: null,
        eventType: "password_reset_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "TOKEN_INVALID_OR_EXPIRED",
        message: "This password reset link has expired or was already used.",
      });
    }

    await this.repo.recordAuditEvent({
      userId,
      eventType: "password_reset_completed_sessions_revoked",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const user = await this.repo.findUserById(userId);
    if (user) {
      await this.revocationPublisher.publish({
        uid: user.uid,
        reason: "password_reset",
      });
      this.voiceBridge?.notifyRevocationCommitted();
    }

    return { ok: true };
  }

  async reauth(
    auth: AuthContext,
    currentPassword: string,
    meta: RequestMeta,
  ): Promise<{ reauthValidUntil: string }> {
    await this.enforceRateLimit(
      "reauth",
      auth.user.id,
      AUTH_RATE_LIMITS.reauth.limit,
      AUTH_RATE_LIMITS.reauth.windowSeconds,
    );

    const passwordHash = await this.repo.findPasswordHashByUserId(auth.user.id);
    if (!passwordHash || !(await verifyPassword(passwordHash, currentPassword))) {
      await this.repo.recordAuditEvent({
        userId: auth.user.id,
        eventType: "reauth_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "INVALID_CREDENTIALS",
        message: "Incorrect password.",
      });
    }

    const until = new Date(Date.now() + REAUTH_WINDOW_MS);
    await this.repo.setSessionReauthUntil(auth.session.id, until);
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "reauth_success",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { reauthValidUntil: until.toISOString() };
  }

  async changePassword(
    auth: AuthContext,
    dto: UpdatePasswordRequestDTO,
    meta: RequestMeta,
  ): Promise<{ ok: true; revokedOtherSessions: number }> {
    await this.enforceRateLimit(
      "change_password",
      auth.user.id,
      AUTH_RATE_LIMITS.changePassword.limit,
      AUTH_RATE_LIMITS.changePassword.windowSeconds,
    );

    const passwordHash = await this.repo.findPasswordHashByUserId(auth.user.id);
    if (!passwordHash || !(await verifyPassword(passwordHash, dto.currentPassword))) {
      await this.repo.recordAuditEvent({
        userId: auth.user.id,
        eventType: "password_change_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "INVALID_CREDENTIALS",
        message: "Current password is incorrect.",
      });
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Choose a new password different from your current password.",
        fieldErrors: {
          newPassword: "Choose a new password different from your current password.",
        },
      });
    }

    const newPasswordHash = await hashPassword(dto.newPassword);
    const revokedIds = await this.repo.updatePasswordAndRevokeOtherSessions({
      userId: auth.user.id,
      keepSessionId: auth.session.id,
      newPasswordHash,
      now: new Date(),
    });

    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "password_changed",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { revokedOtherSessions: revokedIds.length },
    });

    for (const sessionId of revokedIds) {
      await this.revocationPublisher.publish({
        uid: auth.user.uid,
        sessionId,
        reason: "password_reset",
      });
    }
    if (revokedIds.length > 0) {
      this.voiceBridge?.notifyRevocationCommitted();
    }

    return { ok: true, revokedOtherSessions: revokedIds.length };
  }

  async updateProfile(
    auth: AuthContext,
    dto: UpdateProfileRequestDTO,
    meta: RequestMeta,
  ): Promise<AuthSessionResponseDTO> {
    await this.enforceRateLimit(
      "profile",
      auth.user.id,
      AUTH_RATE_LIMITS.profileUpdate.limit,
      AUTH_RATE_LIMITS.profileUpdate.windowSeconds,
    );
    const nickname = assertAllowedNickname(dto.nickname);
    const updated = await this.repo.updateProfile({
      userId: auth.user.id,
      nickname,
      bio: dto.bio.trim(),
      coverId: dto.coverId,
      now: new Date(),
    });
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "profile_updated",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { coverId: dto.coverId },
    });
    return { user: toCurrentPlayerDto(updated) };
  }

  async saveOnboardingNickname(
    auth: AuthContext,
    rawNickname: string,
    meta: RequestMeta,
  ): Promise<AuthSessionResponseDTO> {
    await this.enforceRateLimit(
      "profile",
      auth.user.id,
      AUTH_RATE_LIMITS.profileUpdate.limit,
      AUTH_RATE_LIMITS.profileUpdate.windowSeconds,
    );
    const nickname = assertAllowedNickname(rawNickname);
    const updated = await this.repo.updateProfile({
      userId: auth.user.id,
      nickname,
      markOnboardingComplete: true,
      now: new Date(),
    });
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "onboarding_nickname_set",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { user: toCurrentPlayerDto(updated) };
  }

  async updateAvatar(
    auth: AuthContext,
    avatar: AvatarConfigDTO,
    meta: RequestMeta,
  ): Promise<AuthSessionResponseDTO> {
    await this.enforceRateLimit(
      "profile",
      auth.user.id,
      AUTH_RATE_LIMITS.profileUpdate.limit,
      AUTH_RATE_LIMITS.profileUpdate.windowSeconds,
    );
    const updated = await this.repo.updateAvatar({
      userId: auth.user.id,
      avatar,
      now: new Date(),
    });
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "avatar_updated",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { user: toCurrentPlayerDto(updated) };
  }

  async exportMyData(auth: AuthContext, meta: RequestMeta): Promise<UserDataExport> {
    await this.enforceRateLimit(
      "data_export",
      auth.user.id,
      AUTH_RATE_LIMITS.dataExport.limit,
      AUTH_RATE_LIMITS.dataExport.windowSeconds,
    );
    const data = await this.repo.exportUserData(auth.user.id, new Date());
    if (!data) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "NOT_FOUND",
        message: "Account not found.",
      });
    }
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "data_export_requested",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return data;
  }

  async scheduleAccountDeletion(
    auth: AuthContext,
    currentPassword: string,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<AuthSessionResponseDTO> {
    await this.enforceRateLimit(
      "account_deletion",
      auth.user.id,
      AUTH_RATE_LIMITS.accountDeletion.limit,
      AUTH_RATE_LIMITS.accountDeletion.windowSeconds,
    );

    const passwordHash = await this.repo.findPasswordHashByUserId(auth.user.id);
    if (!passwordHash || !(await verifyPassword(passwordHash, currentPassword))) {
      await this.repo.recordAuditEvent({
        userId: auth.user.id,
        eventType: "account_deletion_failed",
        outcome: "failure",
        requestId: meta.requestId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "INVALID_CREDENTIALS",
        message: "Current password is incorrect.",
      });
    }

    const scheduledFor = new Date(now.getTime() + ACCOUNT_DELETION_GRACE_MS);
    const updated = await this.repo.setDeletionSchedule({
      userId: auth.user.id,
      requestedAt: now,
      scheduledFor,
      now,
    });
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "account_deletion_scheduled",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return {
      user: toCurrentPlayerDto(updated, now),
      deletion: toAccountDeletionDto(updated),
    };
  }

  async cancelAccountDeletion(
    auth: AuthContext,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<AuthSessionResponseDTO> {
    await this.enforceRateLimit(
      "account_deletion",
      auth.user.id,
      AUTH_RATE_LIMITS.accountDeletion.limit,
      AUTH_RATE_LIMITS.accountDeletion.windowSeconds,
    );

    const updated = await this.repo.setDeletionSchedule({
      userId: auth.user.id,
      requestedAt: null,
      scheduledFor: null,
      now,
    });
    await this.repo.recordAuditEvent({
      userId: auth.user.id,
      eventType: "account_deletion_cancelled",
      outcome: "success",
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return {
      user: toCurrentPlayerDto(updated, now),
      deletion: toAccountDeletionDto(updated),
    };
  }
}

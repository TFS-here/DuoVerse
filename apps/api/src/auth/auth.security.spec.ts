import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Controller, type ExecutionContext, Module, Post } from "@nestjs/common";
import { NestFactory, Reflector } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { AvatarConfigDTO } from "@duoverse/contracts";
import { AuthSessionResponseSchema, RegisterRequestSchema } from "@duoverse/contracts";
import { ApiException } from "../common/api-exception";
import { createCorsOriginCallback } from "../common/cors-origin";
import { GlobalExceptionFilter } from "../common/global-exception.filter";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import type { AppEnv } from "../config/env.schema";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from "./auth.constants";
import {
  AccountStatusGuard,
  type AuthenticatedRequest,
  AuthGuard,
  CsrfOriginGuard,
  EmailVerifiedGuard,
  RolesGuard,
  REQUIRED_ROLES_KEY,
} from "./auth.guards";
import { AuthService, toCurrentPlayerDto } from "./auth.service";
import type {
  AuditEventInput,
  AuthContext,
  AuthRepository,
  AuthUserRecord,
  EmailSender,
  RateLimiter,
  SessionRecord,
  SessionRevocationEvent,
  SessionRevocationPublisher,
  UserDataExport,
} from "./auth.types";
import {
  createSignedAnonCsrfToken,
  deriveSessionBoundCsrfToken,
  sha256Hex,
} from "./crypto.util";
import { ConsoleEmailSenderService } from "./console-email-sender.service";
import { ResendEmailSenderService } from "./resend-email-sender.service";
import { RedisRateLimiterService } from "./redis-rate-limiter.service";
import type { RedisService } from "../cache/redis.service";

class InMemoryAuthRepository implements AuthRepository {
  users = new Map<string, AuthUserRecord>();
  credentials = new Map<string, string>();
  sessions = new Map<string, SessionRecord>();
  verifyTokens = new Map<string, { id: string; userId: string; expiresAt: Date; consumedAt: Date | null }>();
  resetTokens = new Map<string, { id: string; userId: string; expiresAt: Date; consumedAt: Date | null }>();
  audits: AuditEventInput[] = [];

  async findUserByEmail(email: string) {
    for (const user of this.users.values()) {
      if (user.email === email) {
        return { ...user, passwordHash: this.credentials.get(user.id) ?? null };
      }
    }
    return null;
  }

  async findUserById(userId: string) {
    return this.users.get(userId) ?? null;
  }

  async findPasswordHashByUserId(userId: string) {
    return this.credentials.get(userId) ?? null;
  }

  async createUserWithCredentialAndToken(input: {
    uid: string;
    email: string;
    birthDate: Date;
    avatarJson: AvatarConfigDTO;
    passwordHash: string;
    verificationTokenHash: string;
    verificationExpiresAt: Date;
  }): Promise<AuthUserRecord> {
    const now = new Date();
    const user: AuthUserRecord = {
      id: randomUUID(),
      uid: input.uid,
      email: input.email,
      role: "player",
      nickname: null,
      avatarJson: input.avatarJson,
      level: 1,
      xp: 0,
      birthDate: input.birthDate,
      emailVerifiedAt: null,
      onboardingCompletedAt: null,
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: null,
      restrictedScope: null,
      restrictedUntil: null,
      restrictionReason: null,
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    this.credentials.set(user.id, input.passwordHash);
    this.verifyTokens.set(input.verificationTokenHash, {
      id: randomUUID(),
      userId: user.id,
      expiresAt: input.verificationExpiresAt,
      consumedAt: null,
    });
    return user;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
    mfaVerifiedAt?: Date | null;
  }): Promise<SessionRecord> {
    const now = new Date();
    const session: SessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      reauthValidUntil: null,
      mfaVerifiedAt: input.mfaVerifiedAt ?? null,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: now,
      lastSeenAt: now,
    };
    this.sessions.set(session.id, session);
    return session;
  }

  async findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<AuthContext | null> {
    for (const session of this.sessions.values()) {
      if (
        session.tokenHash === tokenHash &&
        session.revokedAt === null &&
        session.expiresAt.getTime() > now.getTime()
      ) {
        const user = this.users.get(session.userId);
        if (!user) return null;
        return { session, user };
      }
    }
    return null;
  }

  async revokeSessionById(sessionId: string, now: Date): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s && s.revokedAt === null) s.revokedAt = now;
  }

  async revokeAllUserSessions(userId: string, now: Date): Promise<number> {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.userId === userId && s.revokedAt === null) {
        s.revokedAt = now;
        count += 1;
      }
    }
    return count;
  }

  async setSessionReauthUntil(sessionId: string, until: Date): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s) s.reauthValidUntil = until;
  }

  async createEmailVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    this.verifyTokens.set(input.tokenHash, {
      id: randomUUID(),
      userId: input.userId,
      expiresAt: input.expiresAt,
      consumedAt: null,
    });
  }

  async consumeEmailVerificationToken(tokenHash: string, now: Date): Promise<string | null> {
    const t = this.verifyTokens.get(tokenHash);
    if (!t || t.consumedAt !== null || t.expiresAt.getTime() <= now.getTime()) return null;
    t.consumedAt = now;
    const user = this.users.get(t.userId);
    if (user) user.emailVerifiedAt = now;
    return t.userId;
  }

  async createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    this.resetTokens.set(input.tokenHash, {
      id: randomUUID(),
      userId: input.userId,
      expiresAt: input.expiresAt,
      consumedAt: null,
    });
  }

  async consumePasswordResetTokenAndUpdatePassword(input: {
    tokenHash: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<string | null> {
    const t = this.resetTokens.get(input.tokenHash);
    if (!t || t.consumedAt !== null || t.expiresAt.getTime() <= input.now.getTime()) return null;
    t.consumedAt = input.now;
    this.credentials.set(t.userId, input.newPasswordHash);
    await this.revokeAllUserSessions(t.userId, input.now);
    return t.userId;
  }

  async updatePasswordAndRevokeOtherSessions(input: {
    userId: string;
    keepSessionId: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<string[]> {
    this.credentials.set(input.userId, input.newPasswordHash);
    const revokedIds: string[] = [];
    for (const s of this.sessions.values()) {
      if (s.userId === input.userId && s.id !== input.keepSessionId && s.revokedAt === null) {
        s.revokedAt = input.now;
        revokedIds.push(s.id);
      }
    }
    return revokedIds;
  }

  async recordAuditEvent(event: AuditEventInput): Promise<void> {
    this.audits.push(event);
  }

  async updateProfile(input: {
    userId: string;
    nickname: string;
    bio?: string;
    coverId?: string;
    markOnboardingComplete?: boolean;
    now: Date;
  }): Promise<AuthUserRecord> {
    const user = this.users.get(input.userId);
    if (!user) throw new Error("User not found");
    user.nickname = input.nickname;
    if (input.bio !== undefined) user.bio = input.bio;
    if (input.coverId !== undefined) user.coverId = input.coverId;
    if (input.markOnboardingComplete && !user.onboardingCompletedAt) {
      user.onboardingCompletedAt = input.now;
    }
    user.updatedAt = input.now;
    return user;
  }

  async updateAvatar(input: {
    userId: string;
    avatar: AvatarConfigDTO;
    now: Date;
  }): Promise<AuthUserRecord> {
    const user = this.users.get(input.userId);
    if (!user) throw new Error("User not found");
    user.avatarJson = input.avatar;
    user.updatedAt = input.now;
    return user;
  }

  async exportUserData(userId: string, now: Date): Promise<UserDataExport | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    return {
      exportedAtIso: now.toISOString(),
      profile: {
        uid: user.uid,
        nickname: user.nickname,
        bio: user.bio ?? "",
        coverId: user.coverId ?? "cosmic-orbits",
        avatar: user.avatarJson,
        level: user.level,
        xp: user.xp,
        emailVerified: user.emailVerifiedAt !== null,
        onboardingComplete: user.onboardingCompletedAt !== null,
        createdAtIso: user.createdAt.toISOString(),
      },
      privacySettings: null,
      friends: [],
      blocks: [],
      matchHistory: [],
      reportsSubmitted: [],
    };
  }

  async setDeletionSchedule(input: {
    userId: string;
    requestedAt: Date | null;
    scheduledFor: Date | null;
    now: Date;
  }): Promise<AuthUserRecord> {
    const user = this.users.get(input.userId);
    if (!user) throw new Error("User not found");
    user.deletionRequestedAt = input.requestedAt;
    user.deletionScheduledFor = input.scheduledFor;
    user.updatedAt = input.now;
    return user;
  }
}

class InMemoryRateLimiter implements RateLimiter {
  counts = new Map<string, number>();

  async consume(key: string, limit: number, windowSeconds: number) {
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, next);
    return {
      allowed: next <= limit,
      retryAfterSeconds: next <= limit ? 0 : windowSeconds,
    };
  }
}

class CaptureEmailSender implements EmailSender {
  verifyTokens: string[] = [];
  resetTokens: string[] = [];

  async sendVerificationEmail(_to: string, token: string): Promise<void> {
    this.verifyTokens.push(token);
  }
  async sendPasswordResetEmail(_to: string, token: string): Promise<void> {
    this.resetTokens.push(token);
  }
}

class CaptureRevocationPublisher implements SessionRevocationPublisher {
  events: SessionRevocationEvent[] = [];

  async publish(event: SessionRevocationEvent): Promise<void> {
    this.events.push(event);
  }
}

function makeHarness() {
  const repo = new InMemoryAuthRepository();
  const limiter = new InMemoryRateLimiter();
  const emails = new CaptureEmailSender();
  const revocations = new CaptureRevocationPublisher();
  const service = new AuthService(repo, limiter, emails, revocations);
  const meta = { requestId: "req-test-1", ipAddress: "127.0.0.1", userAgent: "node-test" };
  return { repo, limiter, emails, revocations, service, meta };
}

function makeExecCtx(req: Partial<AuthenticatedRequest>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

test("registration hashes password with Argon2id, enforces age policy, hides birthDate, and blocks duplicates", async () => {
  const { repo, service, meta } = makeHarness();

  // Underage rejected neutrally
  await assert.rejects(
    () =>
      service.register(
        { email: "kid@example.com", password: "StrongPassword123", birthDate: "2020-01-01", acceptedTerms: true },
        meta,
      ),
    (err: unknown) => err instanceof ApiException && err.code === "AGE_NOT_ELIGIBLE",
  );

  // Valid register
  const reg = await service.register(
    { email: "Tasnim@Example.COM", password: "StrongPassword123", birthDate: "2000-05-10", acceptedTerms: true },
    meta,
  );
  assert.equal(reg.user.emailVerified, false);
  assert.equal("birthDate" in reg.user, false);
  assert.equal("email" in reg.user, false);

  const storedHash = [...repo.credentials.values()][0]!;
  assert.match(storedHash, /^\$argon2id\$/);
  assert.doesNotMatch(storedHash, /StrongPassword123/);

  // Duplicate email rejected
  await assert.rejects(
    () =>
      service.register(
        { email: "tasnim@example.com", password: "AnotherPassword123", birthDate: "1999-01-01", acceptedTerms: true },
        meta,
      ),
    (err: unknown) => err instanceof ApiException && err.code === "EMAIL_ALREADY_USED",
  );

  // Mass-assignment blocked by strict contract schema
  assert.equal(
    RegisterRequestSchema.safeParse({
      email: "a@b.com",
      password: "Password123",
      birthDate: "2000-01-01",
      acceptedTerms: true,
      role: "admin",
    }).success,
    false,
  );
});

test("register still issues a session with emailVerificationSent=false when email delivery fails", async () => {
  const repo = new InMemoryAuthRepository();
  const limiter = new InMemoryRateLimiter();
  const failingEmails: EmailSender = {
    async sendVerificationEmail() {
      throw new Error("Email delivery failed (HTTP 403).");
    },
    async sendPasswordResetEmail() {
      throw new Error("Email delivery failed (HTTP 403).");
    },
  };
  const service = new AuthService(repo, limiter, failingEmails, new CaptureRevocationPublisher());
  const meta = { requestId: "req-email-fail", ipAddress: "127.0.0.1", userAgent: "node-test" };

  const reg = await service.register(
    { email: "newplayer@example.com", password: "StrongPassword123", birthDate: "2000-01-01", acceptedTerms: true },
    meta,
  );
  assert.equal(reg.emailVerificationSent, false);
  assert.equal(reg.user.emailVerified, false);
  assert.ok(reg.sessionToken.length > 16);
  assert.equal(repo.audits.some((e) => e.eventType === "register_email_failed"), true);

  await assert.rejects(
    () => service.resendVerification({ user: [...repo.users.values()][0]!, session: [...repo.sessions.values()][0]! }, meta),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 503 && err.message.includes("verification email"),
  );
});

test("invalid credentials, account enumeration prevention, and rate limiting work", async () => {
  const { service, emails, meta } = makeHarness();
  await service.register(
    { email: "user@example.com", password: "CorrectPassword123", birthDate: "2000-01-01", acceptedTerms: true },
    meta,
  );

  let unknownCode = "";
  let wrongPwCode = "";
  try {
    await service.login({ email: "ghost@example.com", password: "WrongPassword123" }, meta);
  } catch (err) {
    unknownCode = err instanceof ApiException ? err.code : "";
  }
  try {
    await service.login({ email: "user@example.com", password: "WrongPassword123" }, meta);
  } catch (err) {
    wrongPwCode = err instanceof ApiException ? err.code : "";
  }
  assert.equal(unknownCode, "INVALID_CREDENTIALS");
  assert.equal(wrongPwCode, "INVALID_CREDENTIALS");

  // Generic forgot-password confirmation whether user exists or not
  const f1 = await service.requestPasswordReset("ghost@example.com", meta);
  const f2 = await service.requestPasswordReset("user@example.com", meta);
  assert.deepEqual(f1, { ok: true });
  assert.deepEqual(f2, { ok: true });
  assert.equal(emails.resetTokens.length, 1);

  // Rate limit triggers 429 with retryAfterSeconds
  let hitRateLimit = false;
  for (let i = 0; i < 12; i += 1) {
    try {
      await service.login({ email: "ratelimit@example.com", password: "WrongPassword123" }, meta);
    } catch (err) {
      if (err instanceof ApiException && err.code === "RATE_LIMITED" && err.retryAfterSeconds! > 0) {
        hitRateLimit = true;
        break;
      }
    }
  }
  assert.equal(hitRateLimit, true);
});

test("verification and reset tokens are single-use, reject expired tokens, and reset revokes all sessions", async () => {
  const { repo, revocations, service, emails, meta } = makeHarness();
  const reg = await service.register(
    { email: "alice@example.com", password: "Password123!", birthDate: "1998-06-01", acceptedTerms: true },
    meta,
  );

  // Verification token works once, replay fails
  const verifyToken = emails.verifyTokens[0]!;
  assert.deepEqual(await service.confirmVerification(verifyToken, meta), { verified: true });
  await assert.rejects(
    () => service.confirmVerification(verifyToken, meta),
    (err: unknown) => err instanceof ApiException && err.code === "TOKEN_INVALID_OR_EXPIRED",
  );

  // Expired verification token rejected
  await repo.createEmailVerificationToken({
    userId: [...repo.users.keys()][0]!,
    tokenHash: sha256Hex("expired-verify-token-demo"),
    expiresAt: new Date(Date.now() - 1_000),
  });
  await assert.rejects(
    () => service.confirmVerification("expired-verify-token-demo", meta),
    (err: unknown) => err instanceof ApiException && err.code === "TOKEN_INVALID_OR_EXPIRED",
  );

  // Create second session via login; verify session rotation revokes previous token
  const loginRes = await service.login(
    { email: "alice@example.com", password: "Password123!" },
    meta,
    reg.sessionToken,
  );
  assert.notEqual(loginRes.sessionToken, reg.sessionToken);
  assert.equal(await repo.findActiveSessionByTokenHash(sha256Hex(reg.sessionToken), new Date()), null);
  assert.notEqual(await repo.findActiveSessionByTokenHash(sha256Hex(loginRes.sessionToken), new Date()), null);

  // Create another active session on a second device
  const secondDevice = await service.login(
    { email: "alice@example.com", password: "Password123!" },
    meta,
  );
  assert.notEqual(await repo.findActiveSessionByTokenHash(sha256Hex(secondDevice.sessionToken), new Date()), null);

  // Password reset revokes ALL active sessions & token cannot be reused
  await service.requestPasswordReset("alice@example.com", meta);
  const resetToken = emails.resetTokens[0]!;
  await service.resetPassword({ token: resetToken, newPassword: "NewStrongPassword456!" }, meta);

  assert.equal(await repo.findActiveSessionByTokenHash(sha256Hex(loginRes.sessionToken), new Date()), null);
  assert.equal(await repo.findActiveSessionByTokenHash(sha256Hex(secondDevice.sessionToken), new Date()), null);
  assert.equal(revocations.events.length, 1);
  assert.deepEqual(revocations.events[0], { uid: reg.user.uid, reason: "password_reset" });
  await assert.rejects(
    () => service.resetPassword({ token: resetToken, newPassword: "ThirdPassword789!" }, meta),
    (err: unknown) => err instanceof ApiException && err.code === "TOKEN_INVALID_OR_EXPIRED",
  );

  // Audit log never stores plaintext passwords or raw tokens
  const auditJson = JSON.stringify(repo.audits);
  assert.doesNotMatch(auditJson, /Password123!|NewStrongPassword456!/);
  assert.ok(!auditJson.includes(resetToken));
  assert.ok(!auditJson.includes(verifyToken));
});

test("logout, CSRF/Origin checks, suspended/unverified guards, and RBAC + MFA enforcement work", async () => {
  const { repo, revocations, service, meta } = makeHarness();
  const reg = await service.register(
    { email: "bob@example.com", password: "Password123!", birthDate: "1995-01-01", acceptedTerms: true },
    meta,
  );
  const authCtx = (await repo.findActiveSessionByTokenHash(sha256Hex(reg.sessionToken), new Date()))!;

  // F-04: logout and logoutAll publish exact control-channel revocation events.
  await service.logout(authCtx, meta);
  assert.deepEqual(revocations.events[revocations.events.length - 1], {
    uid: authCtx.user.uid,
    sessionId: authCtx.session.id,
    reason: "logout",
  });
  const loginAgain = await service.login(
    { email: "bob@example.com", password: "Password123!" },
    meta,
  );
  const loginDevice2 = await service.login(
    { email: "bob@example.com", password: "Password123!" },
    meta,
  );
  const authCtx2 = (await repo.findActiveSessionByTokenHash(sha256Hex(loginAgain.sessionToken), new Date()))!;
  const logoutAllRes = await service.logoutAll(authCtx2, meta);
  assert.equal(logoutAllRes.revokedCount, 2);
  assert.equal(await repo.findActiveSessionByTokenHash(sha256Hex(loginAgain.sessionToken), new Date()), null);
  assert.equal(await repo.findActiveSessionByTokenHash(sha256Hex(loginDevice2.sessionToken), new Date()), null);
  assert.deepEqual(revocations.events[revocations.events.length - 1], {
    uid: authCtx2.user.uid,
    reason: "logout",
  });

  // CSRF & Origin guard checks (session-bound HMAC + signed anon token)
  const testSecret = "test-session-secret-minimum-32-characters-long!!";
  const makeHeader = (map: Record<string, string | undefined>) =>
    ((name: string) => map[name.toLowerCase()]) as unknown as AuthenticatedRequest["header"];

  const csrfGuard = new CsrfOriginGuard({
    ALLOWED_ORIGINS: ["http://localhost:3000"],
    SESSION_SECRET: testSecret,
  } as AppEnv);

  const boundToken = deriveSessionBoundCsrfToken(testSecret, reg.sessionToken);
  const anonToken = createSignedAnonCsrfToken(testSecret);

  assert.throws(
    () =>
      csrfGuard.canActivate(
        makeExecCtx({
          method: "POST",
          cookies: { [SESSION_COOKIE_NAME]: reg.sessionToken, [CSRF_COOKIE_NAME]: boundToken },
          header: makeHeader({ origin: "https://evil.example", [CSRF_HEADER_NAME]: boundToken }),
        }),
      ),
    (err: unknown) => err instanceof ApiException && err.code === "ORIGIN_DENIED",
  );
  // Forged matching cookie/header (subdomain cookie-tossing attack) MUST fail HMAC binding
  assert.throws(
    () =>
      csrfGuard.canActivate(
        makeExecCtx({
          method: "POST",
          cookies: { [SESSION_COOKIE_NAME]: reg.sessionToken, [CSRF_COOKIE_NAME]: "forged-tok" },
          header: makeHeader({ origin: "http://localhost:3000", [CSRF_HEADER_NAME]: "forged-tok" }),
        }),
      ),
    (err: unknown) => err instanceof ApiException && err.code === "CSRF_INVALID",
  );
  // Token bound to a different session MUST fail
  assert.throws(
    () =>
      csrfGuard.canActivate(
        makeExecCtx({
          method: "POST",
          cookies: { [SESSION_COOKIE_NAME]: "other-session-token", [CSRF_COOKIE_NAME]: boundToken },
          header: makeHeader({ origin: "http://localhost:3000", [CSRF_HEADER_NAME]: boundToken }),
        }),
      ),
    (err: unknown) => err instanceof ApiException && err.code === "CSRF_INVALID",
  );
  // Valid session-bound token passes
  assert.equal(
    csrfGuard.canActivate(
      makeExecCtx({
        method: "POST",
        cookies: { [SESSION_COOKIE_NAME]: reg.sessionToken, [CSRF_COOKIE_NAME]: boundToken },
        header: makeHeader({ origin: "http://localhost:3000", [CSRF_HEADER_NAME]: boundToken }),
      }),
    ),
    true,
  );
  // Valid signed anon token passes pre-auth endpoints
  assert.equal(
    csrfGuard.canActivate(
      makeExecCtx({
        method: "POST",
        cookies: { [CSRF_COOKIE_NAME]: anonToken },
        header: makeHeader({ origin: "http://localhost:3000", [CSRF_HEADER_NAME]: anonToken }),
      }),
    ),
    true,
  );

  // Unverified user blocked by EmailVerifiedGuard
  assert.throws(
    () => new EmailVerifiedGuard().canActivate(makeExecCtx({ auth: authCtx })),
    (err: unknown) => err instanceof ApiException && err.code === "EMAIL_UNVERIFIED",
  );

  // Suspended user blocked by AccountStatusGuard
  const suspendedCtx: AuthContext = {
    ...authCtx,
    user: { ...authCtx.user, suspendedAt: new Date() },
  };
  const reflector = new Reflector();
  assert.throws(
    () => new AccountStatusGuard(reflector).canActivate(makeExecCtx({ auth: suspendedCtx })),
    (err: unknown) => err instanceof ApiException && err.code === "ACCOUNT_SUSPENDED",
  );

  // Privilege escalation blocked by RolesGuard (player -> admin, and admin without MFA)
  const roleReflector = {
    getAllAndOverride: (key: string) => (key === REQUIRED_ROLES_KEY ? ["admin"] : false),
  } as unknown as Reflector;
  const rolesGuard = new RolesGuard(roleReflector);

  assert.throws(
    () => rolesGuard.canActivate(makeExecCtx({ auth: authCtx })),
    (err: unknown) => err instanceof ApiException && err.code === "FORBIDDEN_ROLE",
  );
  const adminNoMfa: AuthContext = { ...authCtx, user: { ...authCtx.user, role: "admin" } };
  assert.throws(
    () => rolesGuard.canActivate(makeExecCtx({ auth: adminNoMfa })),
    (err: unknown) => err instanceof ApiException && err.code === "MFA_REQUIRED",
  );
  const adminWithMfa: AuthContext = {
    user: { ...authCtx.user, role: "admin" },
    session: { ...authCtx.session, mfaVerifiedAt: new Date() },
  };
  assert.equal(rolesGuard.canActivate(makeExecCtx({ auth: adminWithMfa })), true);

  // Logout revokes session and AuthGuard rejects cookie
  await service.logout(authCtx, meta);
  const authGuard = new AuthGuard(reflector, repo);
  await assert.rejects(
    () =>
      authGuard.canActivate(
        makeExecCtx({ cookies: { [SESSION_COOKIE_NAME]: reg.sessionToken } }),
      ),
    (err: unknown) => err instanceof ApiException && err.code === "UNAUTHENTICATED",
  );
});

test("RedisRateLimiterService fails closed (503) on Redis failure and ConsoleEmailSender rejects production without logging tokens", async () => {
  const logs: unknown[] = [];
  const logger = {
    info: (m: string, meta?: unknown) => logs.push({ level: "info", m, meta }),
    error: (m: string, meta?: unknown) => logs.push({ level: "error", m, meta }),
  } as unknown as StructuredLoggerService;

  // Redis unavailable -> MUST fail closed with 503 (never silently allow)
  const brokenRedis = {
    getClient: () => ({
      status: "ready",
      connect: async () => {},
      eval: async () => {
        throw new Error("ECONNREFUSED");
      },
    }),
  } as unknown as RedisService;
  const limiter = new RedisRateLimiterService(brokenRedis, logger);
  await assert.rejects(
    () => limiter.consume("login:ip", 10, 900),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 503,
  );

  // ConsoleEmailSender throws in production
  const prodSender = new ConsoleEmailSenderService(
    { NODE_ENV: "production", EMAIL_PROVIDER: "console" } as AppEnv,
    logger,
  );
  await assert.rejects(() => prodSender.sendVerificationEmail("a@b.com", "secret-raw-token"));

  // In development, succeeds and NEVER logs raw token
  const devSender = new ConsoleEmailSenderService(
    { NODE_ENV: "development", EMAIL_PROVIDER: "console" } as AppEnv,
    logger,
  );
  await devSender.sendPasswordResetEmail("a@b.com", "super-secret-reset-token-123");
  assert.doesNotMatch(JSON.stringify(logs), /super-secret-reset-token-123|secret-raw-token/);
});

test("M13.1 toCurrentPlayerDto aligns chat, voice, chat_and_voice, permanent & expired restrictions with AuthSessionResponseSchema", () => {
  const now = new Date("2026-12-28T17:00:00.000Z");
  const future = new Date(now.getTime() + 3_600_000);
  const past = new Date(now.getTime() - 3_600_000);
  const baseUser: AuthUserRecord = {
    id: randomUUID(),
    uid: "DV-RSTR-2345",
    email: "rstr@example.com",
    role: "player",
    nickname: "PlayerOne",
    avatarJson: null,
    level: 2,
    xp: 40,
    birthDate: new Date("2000-01-01T00:00:00.000Z"),
    emailVerifiedAt: now,
    onboardingCompletedAt: now,
    suspendedAt: null,
    suspendedUntil: null,
    suspensionReason: null,
    restrictedScope: null,
    restrictedUntil: null,
    restrictionReason: null,
    mfaEnabled: false,
    createdAt: now,
    updatedAt: now,
  };

  for (const scope of ["chat", "voice", "chat_and_voice"] as const) {
    // Active timed restriction MUST appear (never hidden as null) and parse cleanly
    const timedDto = toCurrentPlayerDto(
      { ...baseUser, restrictedScope: scope, restrictedUntil: future, restrictionReason: "Abuse" },
      now,
    );
    assert.deepEqual(timedDto.restriction, {
      scope,
      reason: "Abuse",
      untilIso: future.toISOString(),
    });
    assert.equal(AuthSessionResponseSchema.safeParse({ user: timedDto }).success, true);

    // Permanent restriction (restrictedUntil: null) MUST serialize untilIso: null and parse cleanly
    const permDto = toCurrentPlayerDto(
      { ...baseUser, restrictedScope: scope, restrictedUntil: null, restrictionReason: "Permanent" },
      now,
    );
    assert.deepEqual(permDto.restriction, {
      scope,
      reason: "Permanent",
      untilIso: null,
    });
    assert.equal(AuthSessionResponseSchema.safeParse({ user: permDto }).success, true);

    // Expired restriction MUST return null
    const expDto = toCurrentPlayerDto(
      { ...baseUser, restrictedScope: scope, restrictedUntil: past, restrictionReason: "Old" },
      now,
    );
    assert.equal(expDto.restriction, null);
    assert.equal(AuthSessionResponseSchema.safeParse({ user: expDto }).success, true);
  }
});

test("CORS origin callback rejects disallowed Origin with 403 ORIGIN_DENIED over HTTP (not 500)", async () => {
  @Controller("probe")
  class ProbeController {
    @Post()
    ok() {
      return { ok: true };
    }
  }

  @Module({ controllers: [ProbeController] })
  class ProbeModule {}

  const silentLogger = {
    info() {},
    warn() {},
    error() {},
  } as unknown as StructuredLoggerService;

  const app = await NestFactory.create<NestExpressApplication>(ProbeModule, { logger: false });
  app.enableCors({
    origin: createCorsOriginCallback(new Set(["https://app.duoverse.test"])),
    credentials: true,
  });
  app.useGlobalFilters(new GlobalExceptionFilter(silentLogger));
  await app.listen(0, "127.0.0.1");

  try {
    const addr = app.getHttpServer().address();
    assert.ok(addr && typeof addr === "object");
    const base = `http://127.0.0.1:${addr.port}`;

    // Disallowed Origin -> 403 ORIGIN_DENIED, no Access-Control-Allow-Origin
    const denied = await fetch(`${base}/probe`, {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
    const deniedJson = (await denied.json()) as { error?: { code?: string } };
    assert.equal(deniedJson.error?.code, "ORIGIN_DENIED");

    // Allowed Origin -> 201 with matching Access-Control-Allow-Origin
    const allowed = await fetch(`${base}/probe`, {
      method: "POST",
      headers: { Origin: "https://app.duoverse.test" },
    });
    assert.equal(allowed.status, 201);
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://app.duoverse.test");

    // Missing Origin (health probes / server-to-server) -> 201
    const noOrigin = await fetch(`${base}/probe`, { method: "POST" });
    assert.equal(noOrigin.status, 201);
  } finally {
    await app.close();
  }
});

test("ResendEmailSenderService posts verification/reset links, rejects placeholder keys, and never logs secrets", async () => {
  const logs: Array<{ event: string; meta: Record<string, unknown> }> = [];
  const logger = {
    info(event: string, meta: Record<string, unknown> = {}) {
      logs.push({ event, meta });
    },
    warn(event: string, meta: Record<string, unknown> = {}) {
      logs.push({ event, meta });
    },
    error(event: string, meta: Record<string, unknown> = {}) {
      logs.push({ event, meta });
    },
  } as unknown as StructuredLoggerService;

  const baseEnv: AppEnv = {
    NODE_ENV: "production",
    PORT: 4000,
    HOST: "0.0.0.0",
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    REDIS_URL: "redis://localhost:6379",
    SESSION_SECRET: "x".repeat(32),
    ALLOWED_ORIGINS: ["https://duoverse-iodt.onrender.com/"],
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
    EMAIL_PROVIDER: "resend",
    EMAIL_API_KEY: "unused-staging",
    EMAIL_FROM: "DuoVerse <noreply@example.test>",
    STORAGE_ENDPOINT: "",
    STORAGE_BUCKET: "",
    STORAGE_ACCESS_KEY: "",
    STORAGE_SECRET_KEY: "",
    STORAGE_REGION: "auto",
  };

  // Placeholder key fails before touching network
  const unconfigured = new ResendEmailSenderService(baseEnv, logger);
  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => unconfigured.sendVerificationEmail("user@example.test", "secret-tok-1"),
      /not configured/,
    );
    assert.equal(fetchCalled, false);

    // Configured key calls Resend HTTPS API with properly encoded URLs
    const calls: Array<{ url: string; auth: string | null; body: { from: string; to: string[]; subject: string; text: string; html: string } }> = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        auth: headers.get("authorization"),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(JSON.stringify({ id: "re_msg_123" }), { status: 200 });
    }) as typeof fetch;

    const fakeApiKey = "re_test_fake_key_never_logged";
    const configured = new ResendEmailSenderService({ ...baseEnv, EMAIL_API_KEY: fakeApiKey }, logger);
    await configured.sendVerificationEmail("player@example.test", "tok/verify+1");
    await configured.sendPasswordResetEmail("player@example.test", "tok/reset+2");

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.url, "https://api.resend.com/emails");
    assert.equal(calls[0]?.auth, `Bearer ${fakeApiKey}`);
    assert.equal(
      calls[0]?.body.text.includes("https://duoverse-iodt.onrender.com/verify-email/tok%2Fverify%2B1"),
      true,
    );
    assert.equal(
      calls[1]?.body.text.includes("https://duoverse-iodt.onrender.com/reset-password/tok%2Freset%2B2"),
      true,
    );

    // Non-2xx response throws clean error without leaking response body
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: "private provider body" }), { status: 422 })) as typeof fetch;
    await assert.rejects(
      () => configured.sendVerificationEmail("player@example.test", "tok-err"),
      (err: unknown) =>
        err instanceof Error && err.message.includes("HTTP 422") && !err.message.includes("private provider body"),
    );

    const serializedLogs = JSON.stringify(logs);
    assert.equal(serializedLogs.includes(fakeApiKey), false);
    assert.equal(serializedLogs.includes("player@example.test"), false);
    assert.equal(serializedLogs.includes("tok/verify"), false);
    assert.equal(serializedLogs.includes("tok/reset"), false);
    assert.equal(serializedLogs.includes("tok-err"), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("updateProfile, updateAvatar, and saveOnboardingNickname persist safely and reject reserved nicknames", async () => {
  const repo = new InMemoryAuthRepository();
  const service = new AuthService(
    repo,
    new InMemoryRateLimiter(),
    new CaptureEmailSender(),
    new CaptureRevocationPublisher(),
  );
  const meta = { requestId: "req-prof", ipAddress: "127.0.0.1", userAgent: "test" };
  const created = await repo.createUserWithCredentialAndToken({
    uid: "DV-PRUF-2345",
    email: "profile@example.test",
    birthDate: new Date("2000-01-01T00:00:00.000Z"),
    avatarJson: {
      bg: "#3D3178",
      skin: "#C68642",
      hair: "#241936",
      outfit: "#8B6DF0",
      hairStyle: "short",
      accessory: "none",
    },
    passwordHash: "hash",
    verificationTokenHash: sha256Hex("tok-p"),
    verificationExpiresAt: new Date(Date.now() + 60_000),
  });
  const auth: AuthContext = {
    user: created,
    session: {
      id: randomUUID(),
      userId: created.id,
      tokenHash: sha256Hex("sess-p"),
      reauthValidUntil: null,
      mfaVerifiedAt: null,
      ipAddress: null,
      userAgent: null,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      lastSeenAt: new Date(),
    },
  };

  await assert.rejects(
    () => service.saveOnboardingNickname(auth, "Admin", meta),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 400 && err.code === "VALIDATION_ERROR",
  );

  const onboarded = await service.saveOnboardingNickname(auth, "তাসনিম", meta);
  assert.equal(onboarded.user.nickname, "তাসনিম");
  assert.equal(onboarded.user.onboardingComplete, true);

  const updatedProfile = await service.updateProfile(
    auth,
    { nickname: "TasnimBD", bio: "Love Four in a Row!", coverId: "calm-waves" },
    meta,
  );
  assert.equal(updatedProfile.user.nickname, "TasnimBD");
  assert.equal(updatedProfile.user.bio, "Love Four in a Row!");
  assert.equal(updatedProfile.user.coverId, "calm-waves");
  assert.equal("email" in updatedProfile.user, false);
  assert.equal("birthDate" in updatedProfile.user, false);

  const nextAvatar: AvatarConfigDTO = {
    bg: "#1F4A63",
    skin: "#E0AC85",
    hair: "#100C1C",
    outfit: "#5EDDF0",
    hairStyle: "long",
    accessory: "glasses",
  };
  const updatedAvatar = await service.updateAvatar(auth, nextAvatar, meta);
  assert.deepEqual(updatedAvatar.user.avatar, nextAvatar);
  assert.equal(AuthSessionResponseSchema.safeParse(updatedAvatar).success, true);
  assert.equal(repo.audits.some((e) => e.eventType === "onboarding_nickname_set"), true);
  assert.equal(repo.audits.some((e) => e.eventType === "profile_updated"), true);
  assert.equal(repo.audits.some((e) => e.eventType === "avatar_updated"), true);
});

test("changePassword verifies current password, keeps active session, revokes other sessions, and updates hash", async () => {
  const repo = new InMemoryAuthRepository();
  const publisher = new CaptureRevocationPublisher();
  const service = new AuthService(
    repo,
    new InMemoryRateLimiter(),
    new CaptureEmailSender(),
    publisher,
  );
  const meta = { requestId: "req-pwc", ipAddress: "127.0.0.1", userAgent: "test" };

  const reg = await service.register(
    {
      email: "pwchange@example.test",
      password: "OldPassword#123",
      birthDate: "2000-01-01",
      acceptedTerms: true,
    },
    meta,
  );
  const user = [...repo.users.values()][0]!;
  const sessions = [...repo.sessions.values()];
  const currentSession = sessions[0]!;
  const otherSession = await repo.createSession({
    userId: user.id,
    tokenHash: sha256Hex("other-device-token"),
    expiresAt: new Date(Date.now() + 60_000),
    ipAddress: "127.0.0.2",
    userAgent: "other-browser",
  });
  const auth: AuthContext = { user, session: currentSession };
  assert.equal(Boolean(reg.user.uid), true);

  await assert.rejects(
    () =>
      service.changePassword(
        auth,
        { currentPassword: "WrongPassword#1", newPassword: "NewPassword#456" },
        meta,
      ),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 401 && err.code === "INVALID_CREDENTIALS",
  );

  await assert.rejects(
    () =>
      service.changePassword(
        auth,
        { currentPassword: "OldPassword#123", newPassword: "OldPassword#123" },
        meta,
      ),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 400 && err.code === "VALIDATION_ERROR",
  );

  const res = await service.changePassword(
    auth,
    { currentPassword: "OldPassword#123", newPassword: "NewPassword#456" },
    meta,
  );
  assert.deepEqual(res, { ok: true, revokedOtherSessions: 1 });
  assert.equal(currentSession.revokedAt, null);
  assert.notEqual(otherSession.revokedAt, null);
  assert.equal(publisher.events.length, 1);
  assert.equal(publisher.events[0]?.sessionId, otherSession.id);

  // Old password fails, new password succeeds.
  await assert.rejects(
    () => service.login({ email: "pwchange@example.test", password: "OldPassword#123" }, meta),
    (err: unknown) => err instanceof ApiException && err.code === "INVALID_CREDENTIALS",
  );
  const relogin = await service.login(
    { email: "pwchange@example.test", password: "NewPassword#456" },
    meta,
  );
  assert.equal(relogin.user.uid, user.uid);

  const exported = await service.exportMyData(auth, meta);
  assert.equal(exported.profile.uid, user.uid);
  assert.equal("passwordHash" in exported, false);
  assert.equal("birthDate" in exported.profile, false);
  assert.equal("email" in exported.profile, false);
  assert.equal(repo.audits.some((e) => e.eventType === "data_export_requested"), true);

  // Account deletion 14-day schedule & cancel lifecycle.
  await assert.rejects(
    () => service.scheduleAccountDeletion(auth, "WrongPassword#1", meta),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 401 && err.code === "INVALID_CREDENTIALS",
  );
  const scheduled = await service.scheduleAccountDeletion(auth, "NewPassword#456", meta);
  assert.equal(scheduled.deletion?.status, "scheduled_deletion");
  assert.equal(Boolean(scheduled.deletion?.scheduledForIso), true);
  assert.equal(service.getMe(auth).deletion?.status, "scheduled_deletion");
  const cancelled = await service.cancelAccountDeletion(auth, meta);
  assert.equal(cancelled.deletion?.status, "active");
  assert.equal(cancelled.deletion?.scheduledForIso, null);
  assert.equal(repo.audits.some((e) => e.eventType === "account_deletion_scheduled"), true);
  assert.equal(repo.audits.some((e) => e.eventType === "account_deletion_cancelled"), true);
});

import type { AvatarConfigDTO, UserRole } from "@duoverse/contracts";

export type AuditOutcome = "success" | "failure" | "blocked";

export type RestrictedScope = "chat" | "voice" | "chat_and_voice";

export interface AuthUserRecord {
  id: string;
  uid: string;
  email: string;
  role: UserRole;
  nickname: string | null;
  bio?: string;
  coverId?: string;
  avatarJson: AvatarConfigDTO | null;
  level: number;
  xp: number;
  birthDate: Date;
  emailVerifiedAt: Date | null;
  onboardingCompletedAt: Date | null;
  suspendedAt: Date | null;
  suspendedUntil: Date | null;
  suspensionReason: string | null;
  restrictedScope: RestrictedScope | null;
  restrictedUntil: Date | null;
  restrictionReason: string | null;
  mfaEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  reauthValidUntil: Date | null;
  mfaVerifiedAt: Date | null;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface AuthContext {
  user: AuthUserRecord;
  session: SessionRecord;
}

export interface AuditEventInput {
  userId: string | null;
  eventType: string;
  outcome: AuditOutcome;
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<(AuthUserRecord & { passwordHash: string | null }) | null>;
  findUserById(userId: string): Promise<AuthUserRecord | null>;
  findPasswordHashByUserId(userId: string): Promise<string | null>;

  createUserWithCredentialAndToken(input: {
    uid: string;
    email: string;
    birthDate: Date;
    avatarJson: AvatarConfigDTO;
    passwordHash: string;
    verificationTokenHash: string;
    verificationExpiresAt: Date;
  }): Promise<AuthUserRecord>;

  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
    mfaVerifiedAt?: Date | null;
  }): Promise<SessionRecord>;

  findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<AuthContext | null>;
  revokeSessionById(sessionId: string, now: Date): Promise<void>;
  revokeAllUserSessions(userId: string, now: Date): Promise<number>;
  setSessionReauthUntil(sessionId: string, until: Date): Promise<void>;

  updateProfile(input: {
    userId: string;
    nickname: string;
    bio?: string;
    coverId?: string;
    markOnboardingComplete?: boolean;
    now: Date;
  }): Promise<AuthUserRecord>;
  updateAvatar(input: {
    userId: string;
    avatar: AvatarConfigDTO;
    now: Date;
  }): Promise<AuthUserRecord>;

  createEmailVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  consumeEmailVerificationToken(tokenHash: string, now: Date): Promise<string | null>;

  createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  consumePasswordResetTokenAndUpdatePassword(input: {
    tokenHash: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<string | null>;
  updatePasswordAndRevokeOtherSessions(input: {
    userId: string;
    keepSessionId: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<string[]>;

  recordAuditEvent(event: AuditEventInput): Promise<void>;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

export interface EmailSender {
  sendVerificationEmail(toEmail: string, token: string): Promise<void>;
  sendPasswordResetEmail(toEmail: string, token: string): Promise<void>;
}

export interface SessionRevocationEvent {
  uid: string;
  sessionId?: string;
  reason: "logout" | "password_reset" | "suspended" | "blocked" | "revoked";
}

export interface SessionRevocationPublisher {
  publish(event: SessionRevocationEvent): Promise<void>;
}

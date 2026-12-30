import type { AvatarConfigDTO } from "@duoverse/contracts";

export const SESSION_COOKIE_NAME = "dv_session";
export const CSRF_COOKIE_NAME = "dv_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1_000; // 7 days
export const EMAIL_VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1_000; // 24 hours
export const PASSWORD_RESET_TOKEN_TTL_MS = 30 * 60 * 1_000; // 30 minutes
export const REAUTH_WINDOW_MS = 10 * 60 * 1_000; // 10 minutes
export const ACCOUNT_DELETION_GRACE_MS = 14 * 24 * 60 * 60 * 1_000; // 14 days

export const AUTH_REPOSITORY = Symbol("AUTH_REPOSITORY");
export const RATE_LIMITER = Symbol("RATE_LIMITER");
export const EMAIL_SENDER = Symbol("EMAIL_SENDER");
export const SESSION_REVOCATION_PUBLISHER = Symbol("SESSION_REVOCATION_PUBLISHER");
export const CONTROL_DISCONNECT_CHANNEL = "dv:control:disconnect";

export const DEFAULT_AVATAR_CONFIG: AvatarConfigDTO = {
  bg: "#3D3178",
  skin: "#C68642",
  hair: "#241936",
  outfit: "#8B6DF0",
  hairStyle: "short",
  accessory: "none",
};

export const AUTH_RATE_LIMITS = {
  register: { limit: 5, windowSeconds: 3600 },
  login: { limit: 10, windowSeconds: 900 },
  forgotPassword: { limit: 5, windowSeconds: 3600 },
  resetPassword: { limit: 10, windowSeconds: 900 },
  verifyConfirm: { limit: 10, windowSeconds: 900 },
  verifyResend: { limit: 3, windowSeconds: 3600 },
  reauth: { limit: 5, windowSeconds: 900 },
  changePassword: { limit: 5, windowSeconds: 900 },
  dataExport: { limit: 3, windowSeconds: 3600 },
  accountDeletion: { limit: 5, windowSeconds: 3600 },
  profileUpdate: { limit: 20, windowSeconds: 60 },
} as const;

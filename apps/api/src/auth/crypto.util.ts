import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

const UID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const MINIMUM_AGE_YEARS = 13;
export const ADULT_AGE_YEARS = 18;

/** Argon2id parameters aligned with OWASP baseline recommendations. */
const ARGON2ID_OPTIONS = {
  algorithm: 2 as const, // Argon2id
  memoryCost: 19_456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
};

let dummyHashPromise: Promise<string> | null = null;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2ID_OPTIONS);
}

export async function verifyPassword(passwordHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(passwordHash, plain, ARGON2ID_OPTIONS);
  } catch {
    return false;
  }
}

/** Runs a constant-cost Argon2id verification against a dummy hash to reduce timing enumeration. */
export async function verifyAgainstDummyHash(plain: string): Promise<void> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword("duoverse-dummy-password-never-matches-any-user");
  }
  const dummy = await dummyHashPromise;
  await verifyPassword(dummy, plain);
}

/** Generates a 256-bit CSPRNG opaque token (base64url encoded). */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Stores tokens strictly as SHA-256 hex digests (never plaintext in DB or logs). */
export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

/** Constant-time equality check for CSRF tokens and digests. */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function hmacSha256Hex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data, "utf8").digest("hex");
}

/**
 * Derives a deterministic CSRF token cryptographically bound to the authenticated session.
 * Prevents sibling-subdomain cookie-tossing CSRF fixation.
 */
export function deriveSessionBoundCsrfToken(sessionSecret: string, rawSessionToken: string): string {
  return `s.${hmacSha256Hex(sessionSecret, `csrf-session:${sha256Hex(rawSessionToken)}`)}`;
}

/** Creates an HMAC-signed anonymous CSRF token for pre-auth endpoints (/login, /register). */
export function createSignedAnonCsrfToken(sessionSecret: string): string {
  const nonce = randomBytes(16).toString("base64url");
  const sig = hmacSha256Hex(sessionSecret, `csrf-anon:${nonce}`);
  return `a.${nonce}.${sig}`;
}

/**
 * Verifies double-submit CSRF cookie + header AND enforces HMAC binding:
 * - When a session cookie is present, token MUST match the session-bound HMAC.
 * - When unauthenticated, token MUST carry a valid server-signed anonymous HMAC.
 */
export function verifyBoundCsrfToken(input: {
  sessionSecret: string;
  cookieToken: string | undefined;
  headerToken: string | undefined;
  rawSessionToken: string | undefined;
}): boolean {
  const { sessionSecret, cookieToken, headerToken, rawSessionToken } = input;
  if (!cookieToken || !headerToken) return false;
  if (!constantTimeEqual(cookieToken, headerToken)) return false;

  if (rawSessionToken) {
    const expected = deriveSessionBoundCsrfToken(sessionSecret, rawSessionToken);
    return constantTimeEqual(cookieToken, expected);
  }

  const parts = cookieToken.split(".");
  if (parts.length !== 3 || parts[0] !== "a" || !parts[1] || !parts[2]) return false;
  const expectedSig = hmacSha256Hex(sessionSecret, `csrf-anon:${parts[1]}`);
  return constantTimeEqual(parts[2], expectedSig);
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Generates an immutable DV-XXXX-XXXX public identifier omitting 0, O, 1, I. */
export function generatePlayerUid(): string {
  const bytes = randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    const byte = bytes[i] ?? 0;
    chars += UID_ALPHABET[byte % UID_ALPHABET.length] ?? "A";
  }
  return `DV-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function parseBirthDatePartsUtc(
  birthDate: Date | string,
): { year: number; month: number; day: number; dobMs: number } | null {
  if (birthDate instanceof Date) {
    if (Number.isNaN(birthDate.getTime())) return null;
    return {
      year: birthDate.getUTCFullYear(),
      month: birthDate.getUTCMonth() + 1,
      day: birthDate.getUTCDate(),
      dobMs: Date.UTC(
        birthDate.getUTCFullYear(),
        birthDate.getUTCMonth(),
        birthDate.getUTCDate(),
      ),
    };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dob = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, dobMs: dob.getTime() };
}

/** Calculates exact completed age in years using the server UTC clock (never exposed publicly). */
export function calculateAgeUtc(birthDate: Date | string, now = new Date()): number | null {
  const parts = parseBirthDatePartsUtc(birthDate);
  if (!parts || parts.dobMs > now.getTime()) return null;

  let age = now.getUTCFullYear() - parts.year;
  const monthDiff = now.getUTCMonth() + 1 - parts.month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < parts.day)) {
    age -= 1;
  }
  return age;
}

/** Returns true strictly for players aged < 18 using the server UTC clock. */
export function isMinorUtc(birthDate: Date | string, now = new Date()): boolean {
  const age = calculateAgeUtc(birthDate, now);
  if (age === null) return true; // Fail closed if birthDate is invalid/future.
  return age < ADULT_AGE_YEARS;
}

/**
 * Latest birth date (inclusive, UTC `@db.Date`) that is guaranteed >= 18 years old at `now`.
 * Used for database-level nickname discovery filtering without exposing birthDate.
 */
export function getAdultBirthDateCutoffUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear() - ADULT_AGE_YEARS, now.getUTCMonth(), now.getUTCDate()));
}

/** Server-side UTC minimum-age eligibility check (default 13+). */
export function isEligibleAgeUtc(birthDateIso: string, now = new Date()): boolean {
  const age = calculateAgeUtc(birthDateIso, now);
  return age !== null && age >= MINIMUM_AGE_YEARS;
}

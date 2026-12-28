import assert from "node:assert/strict";
import test from "node:test";
import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiException } from "../common/api-exception";
import {
  computeOutboxBackoffMs,
  generateOutboxLeasePair,
  isActiveOutboxLease,
} from "../common/outbox-helpers";
import {
  isScopeRestricted,
  REQUIRED_SCOPE_KEY,
  ScopeRestrictionGuard,
  type AuthenticatedRequest,
  type RestrictedFeatureScope,
} from "../auth/auth.guards";
import { calculateAgeUtc, getAdultBirthDateCutoffUtc, isMinorUtc } from "../auth/crypto.util";
import {
  assertMinorPrivacyUpdateAllowed,
  buildInitialPrivacySettings,
  resolveEffectivePrivacy,
} from "../social/privacy-policy";
import { MessageBodySchema } from "@duoverse/contracts";
import {
  buildMessageOutboxEventId,
  isValidMessageBodyBounds,
  sanitizeMessageBody,
  validateMessageBodyForPersistence,
} from "./messaging.constants";

function makeScopeCtx(
  requiredScope: RestrictedFeatureScope | undefined,
  user: { restrictedScope: string | null; restrictedUntil: Date | null } | undefined,
): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () =>
        ({
          auth: user ? { user } : undefined,
        }) as unknown as AuthenticatedRequest,
    }),
    _scope: requiredScope,
  } as unknown as ExecutionContext;
}

function makeGuard(requiredScope: RestrictedFeatureScope | undefined): ScopeRestrictionGuard {
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === REQUIRED_SCOPE_KEY ? requiredScope : undefined,
  } as unknown as Reflector;
  return new ScopeRestrictionGuard(reflector);
}

test("M13.1 sanitizeMessageBody strips control/bidi chars while keeping Bangla ZWNJ and emoji ZWJ", () => {
  const raw = "\u202Eহ্যালো\u200C বন্ধু\u0000 👨\u200D👩\u200D👧\u200D👦\r\nলাইনে\tআছি\u2066!\u2069";
  const cleaned = sanitizeMessageBody(raw);
  assert.equal(cleaned.includes("\u202E"), false);
  assert.equal(cleaned.includes("\u2066"), false);
  assert.equal(cleaned.includes("\u2069"), false);
  assert.equal(cleaned.includes("\u0000"), false);
  assert.equal(cleaned.includes("\r"), false);
  assert.equal(cleaned.includes("\u200C"), true); // Bangla ZWNJ preserved
  assert.equal(cleaned.includes("\u200D"), true); // Emoji ZWJ preserved
  assert.equal(cleaned.includes("\n"), true);
  assert.equal(isValidMessageBodyBounds(cleaned), true);

  assert.equal(isValidMessageBodyBounds(""), false);
  assert.equal(isValidMessageBodyBounds("a".repeat(501)), false);
  assert.equal(isValidMessageBodyBounds("ক্ষ্ম".repeat(401)), false); // > 2,000 code points
  assert.equal(buildMessageOutboxEventId("m1", "DV-ALCE-2345"), "msg-new:m1:DV-ALCE-2345");

  // Exact parity between MessageBodySchema (contract) and persistence validator
  const parityCases = [
    "\uFDFA".repeat(120),
    "\uFB01".repeat(500),
    "\u202E\u2066",
    `${"\u202E".repeat(600)}hi`,
    "a".repeat(20_000),
    `${"\u202E".repeat(10_000)}hi`,
    "\u202Eহ্যালো\u200C ক্ষ্ম 👨\u200D👩\u200D👧\u200D👦 English\u2069",
  ];
  for (const input of parityCases) {
    const zRes = MessageBodySchema.safeParse(input);
    const pRes = validateMessageBodyForPersistence(input);
    assert.equal(zRes.success, pRes.ok);
    if (zRes.success && pRes.ok) {
      assert.equal(zRes.data, pRes.value);
    }
  }
});

test("M13.1 UTC minor privacy defaults, dynamic 18th birthday transition, and 403 PRIVACY_POLICY_RESTRICTED", () => {
  const now = new Date("2026-12-28T12:00:00.000Z");
  const minorDob = new Date("2010-12-29T00:00:00.000Z"); // turns 16 tomorrow -> 15 today
  const turning18Today = new Date("2008-12-28T00:00:00.000Z"); // turns 18 today
  const adultDob = new Date("2000-05-01T00:00:00.000Z");

  assert.equal(calculateAgeUtc(minorDob, now), 15);
  assert.equal(isMinorUtc(minorDob, now), true);
  assert.equal(calculateAgeUtc(turning18Today, now), 18);
  assert.equal(isMinorUtc(turning18Today, now), false);
  assert.equal(isMinorUtc(adultDob, now), false);
  assert.equal(isMinorUtc("invalid-date", now), true); // Fail closed

  const cutoff = getAdultBirthDateCutoffUtc(now);
  assert.equal(cutoff.toISOString(), "2008-12-28T00:00:00.000Z");
  assert.ok(turning18Today.getTime() <= cutoff.getTime());
  assert.ok(minorDob.getTime() > cutoff.getTime());

  // Stricter initial defaults for 13–17 (including readReceipts: false & showOnlineStatus: false)
  const minorInit = buildInitialPrivacySettings("DV-MINR-2345", minorDob, now);
  assert.equal(minorInit.findableByNickname, false);
  assert.equal(minorInit.friendRequestPolicy, "no_one");
  assert.equal(minorInit.showOnlineStatus, false);
  assert.equal(minorInit.readReceipts, false);
  assert.equal("birthDate" in minorInit, false);
  assert.equal("isMinor" in minorInit, false);

  const adultInit = buildInitialPrivacySettings("DV-ADLT-2345", adultDob, now);
  assert.equal(adultInit.findableByNickname, true);
  assert.equal(adultInit.friendRequestPolicy, "everyone");

  // Even if stored DB row is permissive, resolveEffectivePrivacy clamps minor settings
  const effectiveMinor = resolveEffectivePrivacy(
    { ...minorInit, findableByNickname: true, friendRequestPolicy: "everyone", readReceipts: true },
    minorDob,
    now,
  );
  assert.equal(effectiveMinor.findableByNickname, false);
  assert.equal(effectiveMinor.friendRequestPolicy, "no_one");
  assert.equal(effectiveMinor.readReceipts, true); // Toggleable per Section 3
  assert.equal("birthDate" in effectiveMinor, false);
  assert.equal("isMinor" in effectiveMinor, false);

  // Minor attempting to relax capped fields gets 403 PRIVACY_POLICY_RESTRICTED
  assert.throws(
    () => assertMinorPrivacyUpdateAllowed({ findableByNickname: true }, minorDob, now),
    (err: unknown) =>
      err instanceof ApiException &&
      err.getStatus() === 403 &&
      err.code === "PRIVACY_POLICY_RESTRICTED",
  );
  assert.throws(
    () => assertMinorPrivacyUpdateAllowed({ friendRequestPolicy: "everyone" }, minorDob, now),
    (err: unknown) =>
      err instanceof ApiException &&
      err.getStatus() === 403 &&
      err.code === "PRIVACY_POLICY_RESTRICTED",
  );
  // Toggling readReceipts / showOnlineStatus allowed for minors
  assert.doesNotThrow(() =>
    assertMinorPrivacyUpdateAllowed({ readReceipts: true, showOnlineStatus: true }, minorDob, now),
  );
  // On 18th birthday UTC, relaxing succeeds dynamically
  assert.doesNotThrow(() =>
    assertMinorPrivacyUpdateAllowed(
      { findableByNickname: true, friendRequestPolicy: "everyone" },
      turning18Today,
      now,
    ),
  );
});

test("M13.1 ScopeRestrictionGuard enforces chat, voice, chat_and_voice, and expired restrictions", () => {
  const now = new Date("2026-12-28T12:00:00.000Z");
  const future = new Date(now.getTime() + 60_000);
  const past = new Date(now.getTime() - 60_000);

  assert.equal(isScopeRestricted({ restrictedScope: "chat", restrictedUntil: future }, "chat", now), true);
  assert.equal(isScopeRestricted({ restrictedScope: "chat", restrictedUntil: future }, "voice", now), false);
  assert.equal(isScopeRestricted({ restrictedScope: "voice", restrictedUntil: future }, "voice", now), true);
  assert.equal(isScopeRestricted({ restrictedScope: "voice", restrictedUntil: future }, "chat", now), false);
  assert.equal(isScopeRestricted({ restrictedScope: "chat_and_voice", restrictedUntil: null }, "chat", now), true);
  assert.equal(isScopeRestricted({ restrictedScope: "chat_and_voice", restrictedUntil: null }, "voice", now), true);
  assert.equal(isScopeRestricted({ restrictedScope: "chat", restrictedUntil: past }, "chat", now), false);

  const chatGuard = makeGuard("chat");
  const liveFuture = new Date(Date.now() + 60_000);
  assert.throws(
    () => chatGuard.canActivate(makeScopeCtx("chat", { restrictedScope: "chat", restrictedUntil: liveFuture })),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 403 && err.code === "CHAT_RESTRICTED",
  );
  assert.equal(
    chatGuard.canActivate(makeScopeCtx("chat", { restrictedScope: "voice", restrictedUntil: liveFuture })),
    true,
  );

  const voiceGuard = makeGuard("voice");
  assert.throws(
    () => voiceGuard.canActivate(makeScopeCtx("voice", { restrictedScope: "chat_and_voice", restrictedUntil: null })),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 403 && err.code === "VOICE_RESTRICTED",
  );
  assert.equal(
    voiceGuard.canActivate(makeScopeCtx("voice", { restrictedScope: "chat", restrictedUntil: liveFuture })),
    true,
  );
});

test("M13.1 shared outbox helpers generate distinct UUIDs, cap backoff, and check active leases", () => {
  const pair = generateOutboxLeasePair();
  assert.notEqual(pair.leaseToken, pair.deliveryAttemptId);
  assert.equal(computeOutboxBackoffMs(1), 2_000);
  assert.equal(computeOutboxBackoffMs(20), 60_000);

  const now = new Date("2026-12-28T12:00:00.000Z");
  assert.equal(
    isActiveOutboxLease(
      {
        status: "processing",
        leaseToken: pair.leaseToken,
        deliveryAttemptId: pair.deliveryAttemptId,
        lockedUntil: new Date(now.getTime() + 5_000),
      },
      pair.deliveryAttemptId,
      now,
    ),
    true,
  );
  assert.equal(
    isActiveOutboxLease(
      {
        status: "processing",
        leaseToken: pair.leaseToken,
        deliveryAttemptId: pair.deliveryAttemptId,
        lockedUntil: new Date(now.getTime() - 1_000),
      },
      pair.deliveryAttemptId,
      now,
    ),
    false,
  );
});

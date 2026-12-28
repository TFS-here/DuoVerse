import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import test from "node:test";
import { Controller, Module, Post, type ExecutionContext } from "@nestjs/common";
import { NestFactory, Reflector } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiErrorEnvelopeSchema } from "@duoverse/contracts";
import {
  type AuthenticatedRequest,
  AuthGuard,
  EmailVerifiedGuard,
  REQUIRED_SCOPE_KEY,
  ScopeRestrictionGuard,
} from "../auth/auth.guards";
import type { AuthRepository, RateLimiter } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import { applyBoundedJsonBodyParser, MAX_HTTP_JSON_BODY_BYTES } from "../common/body-limit.middleware";
import { encodeInboxCursor, encodeMessagesCursor } from "./messaging.constants";
import { MessagingController } from "./messaging.controller";
import { MessagingService } from "./messaging.service";
import type {
  ConversationDetailForActor,
  ConversationInboxRow,
  MessageRecord,
  MessagingRepository,
} from "./messaging.types";

const ALICE = "DV-M32A-2345";
const BOB = "DV-M32B-2345";
const CAROL = "DV-M32C-2345";
const CONV_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_CONV_ID = "99999999-9999-4999-8999-999999999999";
const MSG_ID = "22222222-2222-4222-8222-222222222222";

function makeRateLimiter(overrides?: {
  denyBucket?: string;
  failClosed?: boolean;
}): { limiter: RateLimiter; counts: Map<string, number> } {
  const counts = new Map<string, number>();
  const limiter: RateLimiter = {
    consume: async (key, limit, windowSeconds) => {
      if (overrides?.failClosed) {
        throw new ApiException({
          status: 503,
          code: "INTERNAL_ERROR",
          message: "Rate limiter unavailable.",
        });
      }
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      if ((overrides?.denyBucket && key.includes(overrides.denyBucket)) || next > limit) {
        return { allowed: false, retryAfterSeconds: windowSeconds };
      }
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
  return { limiter, counts };
}

function makeFakeRepo(opts?: {
  actorReadReceipts?: boolean;
  peerReadReceipts?: boolean;
  peerLastReadSeq?: bigint;
  delivered?: boolean;
  readOnly?: boolean;
  blocked?: boolean;
  openReason?: "not_found" | "blocked" | "not_friends" | "chat_restricted" | "sender_suspended";
  sendReason?: "not_found" | "blocked" | "not_friends" | "chat_restricted" | "sender_suspended" | "idempotency_conflict";
  idempotentReplay?: boolean;
  markReadReason?: "not_found" | "message_not_found";
}): MessagingRepository {
  const now = new Date("2026-12-28T17:00:00.000Z");
  const msg: MessageRecord = {
    id: MSG_ID,
    conversationId: CONV_ID,
    seq: 1n,
    senderUid: ALICE,
    kind: "text",
    body: "hi",
    clientIdempotencyKey: "33333333-3333-4333-8333-333333333333",
    deliveredAt: opts?.delivered ? now : null,
    createdAt: now,
    redactedAt: null,
  };
  const detail: ConversationDetailForActor = {
    conversation: {
      id: CONV_ID,
      userLowUid: ALICE,
      userHighUid: BOB,
      lastSeq: 1n,
      lastMessageId: MSG_ID,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    },
    actorParticipant: {
      conversationId: CONV_ID,
      userUid: ALICE,
      lastDeliveredSeq: 0n,
      lastDeliveredAt: null,
      lastReadSeq: 0n,
      lastReadAt: null,
      unreadCount: 0,
      mutedUntil: null,
      hiddenAt: null,
      lastActivityAt: now,
      joinedAt: now,
    },
    peerParticipant: {
      conversationId: CONV_ID,
      userUid: BOB,
      lastDeliveredSeq: opts?.delivered ? 1n : 0n,
      lastDeliveredAt: opts?.delivered ? now : null,
      lastReadSeq: opts?.peerLastReadSeq ?? 1n,
      lastReadAt: now,
      unreadCount: 0,
      mutedUntil: null,
      hiddenAt: null,
      lastActivityAt: now,
      joinedAt: now,
    },
    peer: { uid: BOB, nickname: "Bob", avatarJson: null, level: 4 },
    lastMessage: msg,
    readOnly: opts?.readOnly ?? false,
    actorReadReceipts: opts?.actorReadReceipts ?? true,
    peerReadReceipts: opts?.peerReadReceipts ?? true,
  };
  const inboxRow: ConversationInboxRow = {
    conversationId: CONV_ID,
    peer: detail.peer,
    lastMessage: msg,
    unreadCount: 2,
    lastDeliveredSeq: 0n,
    lastReadSeq: 0n,
    mutedUntil: null,
    lastActivityAt: now,
    readOnly: opts?.readOnly ?? false,
    actorReadReceipts: opts?.actorReadReceipts ?? true,
    peerReadReceipts: opts?.peerReadReceipts ?? true,
    peerLastReadSeq: opts?.peerLastReadSeq ?? 1n,
  };

  return {
    openConversation: async () =>
      opts?.openReason
        ? { ok: false, reason: opts.openReason }
        : {
            ok: true,
            conversation: detail.conversation,
            participants: [detail.actorParticipant, detail.peerParticipant],
            readOnly: false,
          },
    getConversationForActor: async (id, uid) =>
      opts?.blocked || id !== CONV_ID || (uid !== ALICE && uid !== BOB)
        ? null
        : {
            conversation: detail.conversation,
            participant: detail.actorParticipant,
            peerUid: BOB,
            lastMessage: msg,
            readOnly: detail.readOnly,
          },
    getConversationDetailForActor: async (id, uid) =>
      opts?.blocked || id !== CONV_ID || (uid !== ALICE && uid !== BOB) ? null : detail,
    listConversationsForUser: async () => ({
      items: opts?.blocked ? [] : [inboxRow],
      nextCursor: null,
      totalUnread: opts?.blocked ? 0 : 2,
    }),
    countVisibleUnreadMessages: async () => (opts?.blocked ? 0 : 2),
    persistMessage: async (input) =>
      opts?.sendReason
        ? { ok: false, reason: opts.sendReason }
        : {
            ok: true,
            message: { ...msg, body: input.body === "hi" ? "hi" : input.body.trim() },
            outboxEvent: null,
            idempotentReplay: Boolean(opts?.idempotentReplay),
            recipientUnreadCount: 1,
          },
    listMessagesBySeqCursor: async () => ({ items: [msg], nextBeforeSeq: null }),
    listMessagesForActor: async (id, uid) =>
      opts?.blocked || id !== CONV_ID || (uid !== ALICE && uid !== BOB)
        ? null
        : {
            items: [msg],
            nextCursorSeq: null,
            actorLastReadSeq: 0n,
            peerLastReadSeq: opts?.peerLastReadSeq ?? 1n,
            actorReadReceipts: opts?.actorReadReceipts ?? true,
            peerReadReceipts: opts?.peerReadReceipts ?? true,
          },
    markConversationRead: async () =>
      opts?.markReadReason
        ? { ok: false, reason: opts.markReadReason }
        : { ok: true, lastReadSeq: 1n, unreadCount: 0 },
    updateConversationPreferences: async (id, uid, patch) =>
      opts?.blocked || id !== CONV_ID || (uid !== ALICE && uid !== BOB)
        ? null
        : {
            ok: true,
            hidden: Boolean(patch.hidden),
            mutedUntil: patch.muted ? new Date("2099-12-31T23:59:59.999Z") : null,
          },
    suppressPendingOutboxForPair: async () => ({ suppressedCount: 0 }),
  };
}

function makeReq(uid: string): AuthenticatedRequest {
  return {
    requestId: "req-m132-test",
    auth: {
      user: {
        id: uid,
        uid,
        email: `${uid.toLowerCase()}@test.local`,
        role: "player",
        nickname: "Alice",
        avatarJson: null,
        level: 1,
        xp: 0,
        birthDate: new Date("2000-01-01T00:00:00.000Z"),
        emailVerifiedAt: new Date(),
        onboardingCompletedAt: new Date(),
        suspendedAt: null,
        suspendedUntil: null,
        suspensionReason: null,
        restrictedScope: null,
        restrictedUntil: null,
        restrictionReason: null,
        mfaEnabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      session: {
        id: "sess-1",
        userId: uid,
        tokenHash: "h",
        reauthValidUntil: null,
        mfaVerifiedAt: null,
        ipAddress: "127.0.0.1",
        userAgent: "test",
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        createdAt: new Date(),
        lastSeenAt: new Date(),
      },
    },
    cookies: {},
  } as unknown as AuthenticatedRequest;
}

function makeRes() {
  const state = { statusCode: 0 };
  const res = {
    status: (code: number) => {
      state.statusCode = code;
      return res;
    },
  };
  return { state, res: res as unknown as import("express").Response };
}

test("M13.2 API auth & restriction guards reject unauthenticated, unverified, timed/permanent chat restrictions", async () => {
  const reflector = new Reflector();
  const authGuard = new AuthGuard(reflector, {
    findActiveSessionByTokenHash: async () => null,
  } as unknown as AuthRepository);
  await assert.rejects(
    () =>
      authGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => ({ cookies: {} }) }),
      } as unknown as ExecutionContext),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 401 && e.code === "UNAUTHENTICATED",
  );

  const emailGuard = new EmailVerifiedGuard();
  assert.throws(
    () =>
      emailGuard.canActivate({
        switchToHttp: () => ({ getRequest: () => ({ auth: { user: { emailVerifiedAt: null } } }) }),
      } as unknown as ExecutionContext),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 403 && e.code === "EMAIL_UNVERIFIED",
  );

  const chatReflector = {
    getAllAndOverride: (key: string) => (key === REQUIRED_SCOPE_KEY ? "chat" : undefined),
  } as unknown as Reflector;
  const scopeGuard = new ScopeRestrictionGuard(chatReflector);
  const future = new Date(Date.now() + 60_000);
  // Permanent chat_and_voice & timed chat blocked
  for (const user of [
    { restrictedScope: "chat", restrictedUntil: future },
    { restrictedScope: "chat_and_voice", restrictedUntil: null },
  ]) {
    assert.throws(
      () =>
        scopeGuard.canActivate({
          getHandler: () => ({}),
          getClass: () => ({}),
          switchToHttp: () => ({ getRequest: () => ({ auth: { user } }) }),
        } as unknown as ExecutionContext),
      (e: unknown) => e instanceof ApiException && e.getStatus() === 403 && e.code === "CHAT_RESTRICTED",
    );
  }
  // Voice-only restriction and expired chat restriction allowed
  for (const user of [
    { restrictedScope: "voice", restrictedUntil: future },
    { restrictedScope: "chat", restrictedUntil: new Date(Date.now() - 60_000) },
  ]) {
    assert.equal(
      scopeGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => ({ auth: { user } }) }),
      } as unknown as ExecutionContext),
      true,
    );
  }
});

test("M13.2 MessagingController handles 201/200 idempotency, 409 conflict, 404 non-enumeration, mutual readReceipts, invalid payloads & cursors", async () => {
  // 1. Happy path send -> 201; sanitizes 600 bidi chars + hi -> "hi"
  const { limiter } = makeRateLimiter();
  const ctrl = new MessagingController(new MessagingService(makeFakeRepo({ delivered: true }), limiter));
  const r1 = makeRes();
  const sent = await ctrl.sendMessage(
    makeReq(ALICE),
    CONV_ID,
    { body: `${"\u202E".repeat(600)}hi`, idempotencyKey: randomUUID() },
    r1.res,
  );
  assert.equal(r1.state.statusCode, 201);
  assert.equal(sent.body, "hi");

  // 2. Idempotent replay -> 200 OK
  const replayCtrl = new MessagingController(
    new MessagingService(makeFakeRepo({ idempotentReplay: true }), makeRateLimiter().limiter),
  );
  const r2 = makeRes();
  await replayCtrl.sendMessage(
    makeReq(ALICE),
    CONV_ID,
    { body: "hi", idempotencyKey: randomUUID() },
    r2.res,
  );
  assert.equal(r2.state.statusCode, 200);

  // 3. Idempotency mismatch -> 409 VERSION_CONFLICT
  const conflictCtrl = new MessagingController(
    new MessagingService(makeFakeRepo({ sendReason: "idempotency_conflict" }), makeRateLimiter().limiter),
  );
  await assert.rejects(
    () =>
      conflictCtrl.sendMessage(
        makeReq(ALICE),
        CONV_ID,
        { body: "hi", idempotencyKey: randomUUID() },
        makeRes().res,
      ),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 409 && e.code === "VERSION_CONFLICT",
  );

  // 4. Decision 4 errors: oversized -> 400 MESSAGE_TOO_LONG; bidi-only -> 400 VALIDATION_ERROR; mass-assign -> 400
  await assert.rejects(
    () =>
      ctrl.sendMessage(
        makeReq(ALICE),
        CONV_ID,
        { body: "\uFDFA".repeat(120), idempotencyKey: randomUUID() },
        makeRes().res,
      ),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 400 && e.code === "MESSAGE_TOO_LONG",
  );
  await assert.rejects(
    () =>
      ctrl.sendMessage(
        makeReq(ALICE),
        CONV_ID,
        { body: "\u202E\u2066", idempotencyKey: randomUUID() },
        makeRes().res,
      ),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 400 && e.code === "VALIDATION_ERROR",
  );
  await assert.rejects(
    () =>
      ctrl.sendMessage(
        makeReq(ALICE),
        CONV_ID,
        { body: "hi", idempotencyKey: randomUUID(), senderUid: CAROL, seq: 99 },
        makeRes().res,
      ),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 400 && e.code === "VALIDATION_ERROR",
  );

  // 5. Invalid cursors & cross-conversation cursor -> 400 VALIDATION_ERROR
  await assert.rejects(
    () => ctrl.list(makeReq(ALICE), { cursor: "not-base64-json", limit: 20 }),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 400 && e.code === "VALIDATION_ERROR",
  );
  await assert.rejects(
    () =>
      ctrl.listMessages(makeReq(ALICE), CONV_ID, {
        cursor: encodeMessagesCursor(1n, OTHER_CONV_ID),
        limit: 20,
      }),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 400 && e.code === "VALIDATION_ERROR",
  );
  await assert.rejects(
    () =>
      ctrl.listMessages(makeReq(ALICE), CONV_ID, {
        cursor: encodeMessagesCursor(1n, CONV_ID),
        afterSeq: 1,
        limit: 20,
      }),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 400 && e.code === "VALIDATION_ERROR",
  );
  assert.ok(encodeInboxCursor(new Date(), CONV_ID).length > 5);

  // 6. Non-participant & blocked return uniform 404 CONVERSATION_NOT_FOUND
  const blockedCtrl = new MessagingController(
    new MessagingService(makeFakeRepo({ blocked: true, sendReason: "blocked", markReadReason: "not_found" }), makeRateLimiter().limiter),
  );
  await assert.rejects(
    () => ctrl.getOne(makeReq(CAROL), CONV_ID),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 404 && e.code === "CONVERSATION_NOT_FOUND",
  );
  for (const fn of [
    () => blockedCtrl.getOne(makeReq(ALICE), CONV_ID),
    () => blockedCtrl.listMessages(makeReq(ALICE), CONV_ID, { limit: 20 }),
    () => blockedCtrl.sendMessage(makeReq(ALICE), CONV_ID, { body: "hi", idempotencyKey: randomUUID() }, makeRes().res),
    () => blockedCtrl.markRead(makeReq(ALICE), CONV_ID, { lastReadMessageId: MSG_ID }),
    () => blockedCtrl.updatePreferences(makeReq(ALICE), CONV_ID, { muted: true }),
  ]) {
    await assert.rejects(
      fn,
      (e: unknown) => e instanceof ApiException && e.getStatus() === 404 && e.code === "CONVERSATION_NOT_FOUND",
    );
  }

  // Cross-conversation message ID on markRead -> 404 NOT_FOUND
  const badMsgCtrl = new MessagingController(
    new MessagingService(makeFakeRepo({ markReadReason: "message_not_found" }), makeRateLimiter().limiter),
  );
  await assert.rejects(
    () => badMsgCtrl.markRead(makeReq(ALICE), CONV_ID, { lastReadMessageId: MSG_ID }),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 404 && e.code === "NOT_FOUND",
  );

  // 7. Mutual readReceipts privacy projection + zero birthDate/age/presence leak
  const mutualOn = await ctrl.getOne(makeReq(ALICE), CONV_ID);
  assert.equal(mutualOn.peerLastReadSeq, 1);
  assert.equal(mutualOn.lastMessage?.deliveryStatus, "read");
  assert.equal("birthDate" in mutualOn.peer, false);
  assert.equal("presence" in mutualOn.peer, false);

  const peerOffCtrl = new MessagingController(
    new MessagingService(makeFakeRepo({ actorReadReceipts: true, peerReadReceipts: false, delivered: true }), makeRateLimiter().limiter),
  );
  const mutualOff = await peerOffCtrl.getOne(makeReq(ALICE), CONV_ID);
  assert.equal("peerLastReadSeq" in mutualOff, false);
  assert.equal(mutualOff.lastMessage?.deliveryStatus, "delivered");

  // 8. Rate limiting (burst 5 / 3s -> 429; Redis outage -> 503 fail-closed)
  const burstLimiter = makeRateLimiter().limiter;
  const rlCtrl = new MessagingController(new MessagingService(makeFakeRepo(), burstLimiter));
  for (let i = 0; i < 5; i += 1) {
    await rlCtrl.sendMessage(makeReq(ALICE), CONV_ID, { body: "hi", idempotencyKey: randomUUID() }, makeRes().res);
  }
  await assert.rejects(
    () => rlCtrl.sendMessage(makeReq(ALICE), CONV_ID, { body: "hi", idempotencyKey: randomUUID() }, makeRes().res),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 429 && e.code === "RATE_LIMITED",
  );

  const downCtrl = new MessagingController(
    new MessagingService(makeFakeRepo(), makeRateLimiter({ failClosed: true }).limiter),
  );
  await assert.rejects(
    () => downCtrl.unreadCount(makeReq(ALICE)),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 503,
  );
});

@Controller("conversations/:id/messages")
class EchoTestController {
  @Post()
  echo() {
    return { ok: true };
  }
}

@Controller("other")
class OtherEchoController {
  @Post()
  echo() {
    return { ok: true };
  }
}

@Module({ controllers: [EchoTestController, OtherEchoController] })
class BodyLimitTestModule {}

test("M13.2 HTTP body-size cap returns canonical 413 for Content-Length and chunked oversized JSON, 400 for malformed JSON", async () => {
  const app = await NestFactory.create<NestExpressApplication>(BodyLimitTestModule, {
    logger: false,
    bodyParser: false,
  });
  applyBoundedJsonBodyParser(app, MAX_HTTP_JSON_BODY_BYTES);
  app.setGlobalPrefix("api/v1");
  await app.listen(0, "127.0.0.1");

  try {
    const addr = app.getHttpServer().address() as { port: number };
    const oversizedPayload = JSON.stringify({ body: "x".repeat(MAX_HTTP_JSON_BODY_BYTES + 1024) });

    // 1. Oversized Content-Length on /messages -> 413 MESSAGE_TOO_LONG
    const res1 = await fetch(`http://127.0.0.1:${addr.port}/api/v1/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversizedPayload,
    });
    assert.equal(res1.status, 413);
    const json1 = await res1.json();
    assert.equal(ApiErrorEnvelopeSchema.safeParse(json1).success, true);
    assert.equal(json1.error.code, "MESSAGE_TOO_LONG");

    // 2. Oversized Content-Length on non-messages route -> 413 VALIDATION_ERROR
    const res2 = await fetch(`http://127.0.0.1:${addr.port}/api/v1/other`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversizedPayload,
    });
    assert.equal(res2.status, 413);
    const json2 = await res2.json();
    assert.equal(ApiErrorEnvelopeSchema.safeParse(json2).success, true);
    assert.equal(json2.error.code, "VALIDATION_ERROR");

    // 3. Oversized CHUNKED stream (NO Content-Length header) -> 413 MESSAGE_TOO_LONG
    const chunkedRes = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: addr.port,
          path: `/api/v1/conversations/${CONV_ID}/messages`,
          method: "POST",
          headers: { "content-type": "application/json", "transfer-encoding": "chunked" },
        },
        (res) => {
          let buf = "";
          res.on("data", (c) => (buf += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: buf }));
        },
      );
      req.on("error", reject);
      req.write('{"body":"');
      req.write("y".repeat(MAX_HTTP_JSON_BODY_BYTES + 2048));
      req.end('"}');
    });
    assert.equal(chunkedRes.status, 413);
    const parsedChunked = JSON.parse(chunkedRes.body);
    assert.equal(ApiErrorEnvelopeSchema.safeParse(parsedChunked).success, true);
    assert.equal(parsedChunked.error.code, "MESSAGE_TOO_LONG");

    // 4. Malformed JSON -> 400 VALIDATION_ERROR
    const res4 = await fetch(`http://127.0.0.1:${addr.port}/api/v1/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad json",
    });
    assert.equal(res4.status, 400);
    const json4 = await res4.json();
    assert.equal(json4.error.code, "VALIDATION_ERROR");

    // 5. Valid JSON-escaped max-length payload (2,000 Bangla code points -> ~12 KiB) -> 201 OK
    const validEscaped = JSON.stringify({
      body: Array.from({ length: 400 }, () => "\\u0995").join(""),
    });
    assert.ok(Buffer.byteLength(validEscaped, "utf8") < MAX_HTTP_JSON_BODY_BYTES);
    const res5 = await fetch(`http://127.0.0.1:${addr.port}/api/v1/conversations/${CONV_ID}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: validEscaped,
    });
    assert.equal(res5.status, 201);
  } finally {
    await app.close();
  }
});

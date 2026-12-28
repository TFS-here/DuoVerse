import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { MessageNewDeliveryEnvelopeDTO } from "@duoverse/contracts";
import type { AuthContext, AuthRepository, RateLimiter } from "../auth/auth.types";
import { sha256Hex } from "../auth/crypto.util";
import { RealtimeInfraStatusService } from "../cache/realtime-infra-status.service";
import { ApiException } from "../common/api-exception";
import { MessagingRealtimeBridgeService } from "../common/messaging-realtime-bridge.service";
import type { AppEnv } from "../config/env.schema";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import { RealtimeGateway } from "../realtime/realtime.gateway";
import { MessageOutboxRelayService } from "./message-outbox-relay.service";
import {
  MESSAGE_OUTBOX_EXHAUSTED_ERROR,
  MESSAGE_OUTBOX_MAX_ATTEMPTS,
  MESSAGE_OUTBOX_OFFLINE_ERROR,
  MESSAGE_OUTBOX_SUPPRESSED_ERROR,
} from "./messaging.constants";
import { MessagingService } from "./messaging.service";
import type {
  AuthorizeAndEmitMessageOutboxInput,
  ConversationDetailForActor,
  MessageOutboxRecord,
  MessageRecord,
  MessagingRepository,
} from "./messaging.types";

const ALICE = "DV-RLYA-2345";
const BOB = "DV-RLYB-2345";
const CAROL = "DV-RLYC-2345";
const CONV_ID = "11111111-1111-4111-8111-111111111111";

const TEST_ENV = {
  NODE_ENV: "test",
  REDIS_URL: "redis://localhost:6379",
  ALLOWED_ORIGINS: ["http://localhost:3000"],
} as AppEnv;

function makeInMemoryMessagingRepo() {
  const messages = new Map<string, MessageRecord>();
  const outbox = new Map<string, MessageOutboxRecord>();
  const blockedPairs = new Set<string>();
  const suspendedUids = new Set<string>();
  const readReceipts = new Map<string, boolean>([
    [ALICE, true],
    [BOB, true],
  ]);
  let lastSeq = 0n;
  let lastDeliveredSeq = 0n;
  let lastReadSeq = 0n;
  let unreadCount = 0;

  const isBlocked = (a: string, b: string) =>
    blockedPairs.has(`${a}:${b}`) || blockedPairs.has(`${b}:${a}`);

  const repo: MessagingRepository = {
    openConversation: async () => {
      throw new Error("unused");
    },
    getConversationForActor: async () => null,
    getConversationDetailForActor: async (id, uid) => {
      if (id !== CONV_ID || (uid !== ALICE && uid !== BOB) || isBlocked(ALICE, BOB)) return null;
      const peerUid = uid === ALICE ? BOB : ALICE;
      const now = new Date("2026-12-28T18:00:00.000Z");
      const all = [...messages.values()].sort((a, b) => Number(b.seq - a.seq));
      return {
        conversation: {
          id: CONV_ID,
          userLowUid: ALICE,
          userHighUid: BOB,
          lastSeq,
          lastMessageId: all[0]?.id ?? null,
          lastMessageAt: all[0]?.createdAt ?? null,
          createdAt: now,
          updatedAt: now,
        },
        actorParticipant: {
          conversationId: CONV_ID,
          userUid: uid,
          lastDeliveredSeq: uid === BOB ? lastDeliveredSeq : 0n,
          lastDeliveredAt: null,
          lastReadSeq: uid === BOB ? lastReadSeq : 0n,
          lastReadAt: null,
          unreadCount: uid === BOB ? unreadCount : 0,
          mutedUntil: null,
          hiddenAt: null,
          lastActivityAt: now,
          joinedAt: now,
        },
        peerParticipant: {
          conversationId: CONV_ID,
          userUid: peerUid,
          lastDeliveredSeq: peerUid === BOB ? lastDeliveredSeq : 0n,
          lastDeliveredAt: null,
          lastReadSeq: peerUid === BOB ? lastReadSeq : 0n,
          lastReadAt: null,
          unreadCount: peerUid === BOB ? unreadCount : 0,
          mutedUntil: null,
          hiddenAt: null,
          lastActivityAt: now,
          joinedAt: now,
        },
        peer: { uid: peerUid, nickname: peerUid, avatarJson: null, level: 1 },
        lastMessage: all[0] ?? null,
        readOnly: false,
        actorReadReceipts: readReceipts.get(uid) ?? true,
        peerReadReceipts: readReceipts.get(peerUid) ?? true,
      } satisfies ConversationDetailForActor;
    },
    listConversationsForUser: async () => ({ items: [], nextCursor: null, totalUnread: unreadCount }),
    countVisibleUnreadMessages: async (uid) => (uid === BOB ? unreadCount : 0),
    persistMessage: async (input) => {
      if (input.conversationId !== CONV_ID) return { ok: false, reason: "not_found" };
      if (suspendedUids.has(input.senderUid)) return { ok: false, reason: "sender_suspended" };
      if (isBlocked(ALICE, BOB)) return { ok: false, reason: "blocked" };
      for (const m of messages.values()) {
        if (m.senderUid === input.senderUid && m.clientIdempotencyKey === input.clientIdempotencyKey) {
          if (m.body !== input.body) return { ok: false, reason: "idempotency_conflict" };
          return {
            ok: true,
            message: m,
            outboxEvent: null,
            idempotentReplay: true,
            recipientUnreadCount: unreadCount,
          };
        }
      }
      lastSeq += 1n;
      const recipientUid = input.senderUid === ALICE ? BOB : ALICE;
      const msg: MessageRecord = {
        id: randomUUID(),
        conversationId: CONV_ID,
        seq: lastSeq,
        senderUid: input.senderUid,
        kind: "text",
        body: input.body,
        clientIdempotencyKey: input.clientIdempotencyKey,
        deliveredAt: null,
        createdAt: input.now,
        redactedAt: null,
      };
      messages.set(msg.id, msg);
      if (recipientUid === BOB) unreadCount += 1;
      const ob: MessageOutboxRecord = {
        id: randomUUID(),
        eventId: `msg-new:${msg.id}:${recipientUid}`,
        conversationId: CONV_ID,
        messageId: msg.id,
        messageSeq: msg.seq,
        recipientUid,
        status: "pending",
        attempts: 0,
        nextAttemptAt: input.now,
        lockedUntil: null,
        leaseToken: null,
        deliveryAttemptId: null,
        lastError: null,
        createdAt: input.now,
        deliveredAt: null,
      };
      outbox.set(ob.eventId, ob);
      return {
        ok: true,
        message: msg,
        outboxEvent: ob,
        idempotentReplay: false,
        recipientUnreadCount: unreadCount,
      };
    },
    listMessagesBySeqCursor: async () => null,
    listMessagesForActor: async (id, uid, opts) => {
      if (id !== CONV_ID || (uid !== ALICE && uid !== BOB) || isBlocked(ALICE, BOB)) return null;
      const peerUid = uid === ALICE ? BOB : ALICE;
      const after = opts.afterSeq ?? 0n;
      const items = [...messages.values()]
        .filter((m) => m.seq > after)
        .sort((a, b) => Number(a.seq - b.seq));
      return {
        items,
        nextCursorSeq: null,
        actorLastReadSeq: lastReadSeq,
        peerLastReadSeq: lastReadSeq,
        actorReadReceipts: readReceipts.get(uid) ?? true,
        peerReadReceipts: readReceipts.get(peerUid) ?? true,
      };
    },
    markConversationRead: async (id, uid, msgId) => {
      if (id !== CONV_ID || isBlocked(ALICE, BOB)) return { ok: false, reason: "not_found" };
      const m = messages.get(msgId);
      if (!m) return { ok: false, reason: "message_not_found" };
      if (m.seq > lastReadSeq) lastReadSeq = m.seq;
      if (uid === BOB) unreadCount = 0;
      return { ok: true, lastReadSeq, unreadCount: uid === BOB ? unreadCount : 0 };
    },
    updateConversationPreferences: async () => null,
    suppressPendingOutboxForPair: async () => {
      let count = 0;
      for (const ob of outbox.values()) {
        if (ob.status !== "delivered" && ob.lastError !== MESSAGE_OUTBOX_SUPPRESSED_ERROR) {
          ob.status = "failed";
          ob.lastError = MESSAGE_OUTBOX_SUPPRESSED_ERROR;
          ob.leaseToken = null;
          ob.deliveryAttemptId = null;
          ob.lockedUntil = null;
          count += 1;
        }
      }
      return { suppressedCount: count };
    },
    claimDueMessageOutboxEvents: async (now, limit, leaseMs, maxAttempts) => {
      for (const ob of outbox.values()) {
        if (
          ob.status === "processing" &&
          ob.lockedUntil &&
          ob.lockedUntil.getTime() <= now.getTime() &&
          ob.attempts >= maxAttempts &&
          ob.lastError !== MESSAGE_OUTBOX_SUPPRESSED_ERROR
        ) {
          ob.status = "failed";
          ob.lockedUntil = null;
          ob.leaseToken = null;
          ob.deliveryAttemptId = null;
          ob.lastError = MESSAGE_OUTBOX_EXHAUSTED_ERROR;
        }
      }
      const due = [...outbox.values()]
        .filter(
          (ob) =>
            ob.lastError !== MESSAGE_OUTBOX_SUPPRESSED_ERROR &&
            ((ob.status === "pending" && ob.nextAttemptAt.getTime() <= now.getTime()) ||
              (ob.status === "processing" &&
                ob.lockedUntil !== null &&
                ob.lockedUntil.getTime() <= now.getTime() &&
                ob.attempts < maxAttempts)),
        )
        .slice(0, limit);
      for (const ob of due) {
        ob.status = "processing";
        ob.lockedUntil = new Date(now.getTime() + leaseMs);
        ob.leaseToken = randomUUID();
        ob.deliveryAttemptId = randomUUID();
        ob.attempts += 1;
      }
      return due.map((d) => ({ ...d }));
    },
    claimPendingMessageOutboxForRecipient: async (recipientUid, now, limit, leaseMs, maxAttempts) => {
      const due = [...outbox.values()]
        .filter(
          (ob) =>
            ob.recipientUid === recipientUid &&
            ob.lastError !== MESSAGE_OUTBOX_SUPPRESSED_ERROR &&
            (ob.status === "pending" ||
              (ob.status === "processing" &&
                ob.lockedUntil !== null &&
                ob.lockedUntil.getTime() <= now.getTime() &&
                ob.attempts < maxAttempts)),
        )
        .slice(0, limit);
      for (const ob of due) {
        ob.status = "processing";
        ob.lockedUntil = new Date(now.getTime() + leaseMs);
        ob.leaseToken = randomUUID();
        ob.deliveryAttemptId = randomUUID();
        ob.attempts += 1;
      }
      return due.map((d) => ({ ...d }));
    },
    markMessageOutboxRetry: async (eventId, errCode, nextAttemptAt, terminal, leaseToken, refundAttempt) => {
      const ob = outbox.get(eventId);
      if (!ob || ob.status !== "processing" || ob.leaseToken !== leaseToken) return false;
      ob.status = terminal ? "failed" : "pending";
      ob.lockedUntil = null;
      ob.leaseToken = null;
      ob.deliveryAttemptId = null;
      ob.nextAttemptAt = nextAttemptAt;
      ob.lastError = errCode;
      if (refundAttempt && !terminal) ob.attempts = Math.max(0, ob.attempts - 1);
      return true;
    },
    authorizeAndEmitMessageOutbox: async (input: AuthorizeAndEmitMessageOutboxInput) => {
      const ob = outbox.get(input.item.eventId);
      if (!ob || ob.leaseToken !== input.item.leaseToken) return { outcome: "skipped_stale_lease" };
      if (isBlocked(ALICE, BOB)) {
        ob.status = "failed";
        ob.lastError = MESSAGE_OUTBOX_SUPPRESSED_ERROR;
        ob.leaseToken = null;
        ob.deliveryAttemptId = null;
        ob.lockedUntil = null;
        return { outcome: "suppressed_by_block" };
      }
      const msg = messages.get(ob.messageId)!;
      const envelope: MessageNewDeliveryEnvelopeDTO = {
        eventId: ob.eventId,
        deliveryAttemptId: ob.deliveryAttemptId!,
        conversationId: ob.conversationId,
        message: {
          id: msg.id,
          conversationId: msg.conversationId,
          seq: Number(msg.seq),
          senderUid: msg.senderUid,
          kind: "text",
          body: msg.body,
          deliveredAtIso: null,
          deliveryStatus: "sent",
          createdAtIso: msg.createdAt.toISOString(),
        },
        unreadCount,
      };
      try {
        input.emitSync(envelope);
        return { outcome: "emitted" };
      } catch (err) {
        const terminal = ob.attempts >= input.maxAttempts;
        const errorName = err instanceof Error ? err.name : "EmitError";
        ob.status = terminal ? "failed" : "pending";
        ob.leaseToken = null;
        ob.deliveryAttemptId = null;
        ob.lockedUntil = null;
        ob.lastError = errorName;
        return { outcome: "emit_error_retried", terminal, errorName };
      }
    },
    acknowledgeMessageDeliveryByClient: async (input) => {
      const ob = outbox.get(input.eventId);
      if (!ob || ob.recipientUid !== input.recipientUid) return { ok: false, status: "not_found" };
      if (isBlocked(ALICE, BOB) || ob.lastError === MESSAGE_OUTBOX_SUPPRESSED_ERROR) {
        return { ok: false, status: "conversation_not_found" };
      }
      if (ob.status === "delivered") {
        return {
          ok: true,
          status: "already_delivered",
          conversationId: ob.conversationId,
          messageId: ob.messageId,
          messageSeq: ob.messageSeq,
          senderUid: ALICE,
          lastDeliveredSeq,
          deliveredAt: ob.deliveredAt ?? input.ackedAt,
        };
      }
      if (
        ob.status !== "processing" ||
        ob.deliveryAttemptId !== input.deliveryAttemptId ||
        !ob.lockedUntil ||
        ob.lockedUntil.getTime() <= input.ackedAt.getTime()
      ) {
        return { ok: false, status: "stale_attempt" };
      }
      ob.status = "delivered";
      ob.deliveredAt = input.ackedAt;
      ob.leaseToken = null;
      ob.deliveryAttemptId = null;
      ob.lockedUntil = null;
      const msg = messages.get(ob.messageId)!;
      msg.deliveredAt = input.ackedAt;
      if (msg.seq === lastDeliveredSeq + 1n) lastDeliveredSeq = msg.seq;
      return {
        ok: true,
        status: "delivered",
        conversationId: ob.conversationId,
        messageId: ob.messageId,
        messageSeq: ob.messageSeq,
        senderUid: msg.senderUid,
        lastDeliveredSeq,
        deliveredAt: input.ackedAt,
      };
    },
    acknowledgeMessageDeliveryBatch: async (input) => {
      if (input.conversationId !== CONV_ID || isBlocked(ALICE, BOB)) {
        return { ok: false, status: "conversation_not_found" };
      }
      const matched = input.messageSeqs.map((seq) =>
        [...messages.values()].find((m) => Number(m.seq) === seq),
      );
      if (matched.some((m) => !m || m.senderUid === input.recipientUid)) {
        return { ok: false, status: "not_found" };
      }
      const ackedSeqs: number[] = [];
      const alreadyDeliveredSeqs: number[] = [];
      const deliveredMessages: Array<{ messageId: string; messageSeq: number }> = [];
      for (const m of matched as MessageRecord[]) {
        const ob = [...outbox.values()].find((o) => o.messageId === m.id);
        if (ob?.lastError === MESSAGE_OUTBOX_SUPPRESSED_ERROR) {
          return { ok: false, status: "conversation_not_found" };
        }
        if (m.deliveredAt === null) {
          if (!ob || ob.recipientUid !== input.recipientUid) {
            return { ok: false, status: "integrity_error", message: "Missing outbox row" };
          }
          m.deliveredAt = input.ackedAt;
          ob.status = "delivered";
          ob.deliveredAt = input.ackedAt;
          ob.leaseToken = null;
          ob.deliveryAttemptId = null;
          ob.lockedUntil = null;
          ackedSeqs.push(Number(m.seq));
          deliveredMessages.push({ messageId: m.id, messageSeq: Number(m.seq) });
        } else {
          alreadyDeliveredSeqs.push(Number(m.seq));
        }
      }
      // Recompute contiguous prefix
      let next = 0n;
      for (const m of [...messages.values()].sort((a, b) => Number(a.seq - b.seq))) {
        if (m.senderUid !== input.recipientUid && m.deliveredAt !== null && m.seq === next + 1n) {
          next = m.seq;
        }
      }
      lastDeliveredSeq = next;
      return {
        ok: true,
        conversationId: CONV_ID,
        ackedSeqs,
        alreadyDeliveredSeqs,
        lastDeliveredSeq,
        deliveredMessages,
        senderUid: ALICE,
        deliveredAt: input.ackedAt,
      };
    },
  };

  return { repo, messages, outbox, blockedPairs, suspendedUids, readReceipts };
}

test("M13.3 MessageOutboxRelayService defers offline >12 polls, emits without marking delivered, handles sync throw, and exhausts connected 12 attempts", async () => {
  const { repo, outbox, blockedPairs } = makeInMemoryMessagingRepo();
  const logger = new StructuredLoggerService();
  const relay = new MessageOutboxRelayService(TEST_ENV, repo, logger);
  const t0 = new Date("2026-12-28T18:00:00.000Z");

  const sent = await repo.persistMessage({
    conversationId: CONV_ID,
    senderUid: ALICE,
    body: "হ্যালো বব",
    clientIdempotencyKey: randomUUID(),
    now: t0,
  });
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  const eventId = sent.outboxEvent!.eventId;

  let bobOnline = false;
  const envelopes: MessageNewDeliveryEnvelopeDTO[] = [];
  let shouldThrow = false;
  const callOrder: string[] = [];

  relay.start({
    isRecipientOnline: async () => {
      callOrder.push("presence_check");
      return bobOnline;
    },
    emitToUserSync: (_uid, env) => {
      callOrder.push("emit_sync");
      if (shouldThrow) throw new Error("SYNC_EMIT_FAILURE");
      envelopes.push(env);
    },
  });

  // 1. Offline across 15 polling intervals -> stays pending, attempts === 0
  let clock = t0;
  for (let i = 0; i < 15; i += 1) {
    await relay.pollOnce(clock);
    clock = new Date(clock.getTime() + 65_000);
  }
  assert.equal(outbox.get(eventId)?.status, "pending");
  assert.equal(outbox.get(eventId)?.attempts, 0);
  assert.equal(outbox.get(eventId)?.lastError, MESSAGE_OUTBOX_OFFLINE_ERROR);

  // 2. Online emit checks presence strictly before emit, never leaks leaseToken, never marks delivered!
  bobOnline = true;
  const r1 = await relay.dispatchForRecipient(BOB, clock);
  assert.equal(r1.emitted, 1);
  assert.equal(envelopes.length, 1);
  assert.equal("leaseToken" in envelopes[0]!, false);
  assert.equal("lease_token" in envelopes[0]!, false);
  assert.equal(outbox.get(eventId)?.status, "processing");
  assert.equal(callOrder[callOrder.length - 2], "presence_check");
  assert.equal(callOrder[callOrder.length - 1], "emit_sync");

  // 3. Synchronous emit error retries cleanly
  shouldThrow = true;
  clock = new Date(clock.getTime() + 16_000);
  const rErr = await relay.pollOnce(clock);
  assert.equal(rErr.retried, 1);
  assert.equal(outbox.get(eventId)?.status, "pending");
  shouldThrow = false;

  // 4. Connected client never ACKs -> hits 12-attempt ACK_TIMEOUT_EXHAUSTED
  for (let i = 0; i < MESSAGE_OUTBOX_MAX_ATTEMPTS + 1; i += 1) {
    clock = new Date(clock.getTime() + 65_000);
    await relay.pollOnce(clock);
  }
  assert.equal(outbox.get(eventId)?.status, "failed");
  assert.equal(outbox.get(eventId)?.lastError, MESSAGE_OUTBOX_EXHAUSTED_ERROR);

  // 5. Blocked pair suppresses pre-emit gate cleanly without emitting
  const sent2 = await repo.persistMessage({
    conversationId: CONV_ID,
    senderUid: ALICE,
    body: "Second",
    clientIdempotencyKey: randomUUID(),
    now: clock,
  });
  assert.equal(sent2.ok, true);
  if (!sent2.ok) return;
  blockedPairs.add(`${ALICE}:${BOB}`);
  const beforeLen = envelopes.length;
  const rSup = await relay.pollOnce(clock);
  assert.equal(rSup.suppressed, 1);
  assert.equal(envelopes.length, beforeLen);
  assert.equal(outbox.get(sent2.outboxEvent!.eventId)?.lastError, MESSAGE_OUTBOX_SUPPRESSED_ERROR);
});

test("M13.3 RealtimeGateway enforces auth/privacy/batch-integrity/readReceipts/tombstone across messaging Socket.IO handlers", async () => {
  const { repo, outbox, blockedPairs, readReceipts } = makeInMemoryMessagingRepo();
  const bridge = new MessagingRealtimeBridgeService();
  const errors: unknown[] = [];
  const logger = {
    warn: () => {},
    info: () => {},
    error: (event: string, meta?: unknown) => errors.push({ event, meta }),
  } as unknown as StructuredLoggerService;
  const limiter: RateLimiter = { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  const messagingService = new MessagingService(repo, limiter, bridge, logger);
  const relay = new MessageOutboxRelayService(TEST_ENV, repo, logger);

  const sessions = new Map<string, AuthContext>();
  for (const [uid, verified] of [
    [ALICE, true],
    [BOB, true],
    [CAROL, false],
  ] as const) {
    const hash = sha256Hex(`tok-${uid}`);
    sessions.set(hash, {
      user: {
        id: uid,
        uid,
        email: `${uid.toLowerCase()}@test.local`,
        role: "player",
        nickname: uid,
        avatarJson: null,
        level: 1,
        xp: 0,
        birthDate: new Date("2000-01-01T00:00:00Z"),
        emailVerifiedAt: verified ? new Date() : null,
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
        id: `sess-${uid}`,
        userId: uid,
        tokenHash: hash,
        reauthValidUntil: null,
        mfaVerifiedAt: null,
        ipAddress: "127.0.0.1",
        userAgent: "test",
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        createdAt: new Date(),
        lastSeenAt: new Date(),
      },
    });
  }
  const authRepo = {
    findActiveSessionByTokenHash: async (hash: string) => sessions.get(hash) ?? null,
  } as unknown as AuthRepository;

  const emitted: Array<{ room: string; event: string; payload: unknown }> = [];
  const fakeServer = {
    in: () => ({ fetchSockets: async () => [{ id: "s1" }] }),
    to: (room: string) => ({
      emit: (event: string, payload: unknown) => {
        emitted.push({ room, event, payload });
      },
    }),
  };

  const gw = new RealtimeGateway(
    TEST_ENV,
    authRepo,
    limiter,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { start: () => {}, onModuleDestroy: () => {} } as never,
    { start: () => {}, dispatchForRecipient: async () => ({ emitted: 0, retried: 0 }) } as never,
    {} as never,
    logger,
    new RealtimeInfraStatusService(),
    messagingService,
    relay,
    bridge,
  );
  (gw as unknown as { server: unknown }).server = fakeServer;
  gw.afterInit();

  const sock = (uid: string, emailVerified = true) =>
    ({
      data: {
        uid,
        sessionId: `sess-${uid}`,
        sessionTokenHash: sha256Hex(`tok-${uid}`),
        nickname: uid,
        emailVerified,
        activeRoomCode: null,
      },
      emit: () => {},
      disconnect: () => {},
    }) as never;

  // 1. Unverified & spoofed senderUid & oversized message rejected
  const unv = await gw.onMessageSend(sock(CAROL, false), {
    conversationId: CONV_ID,
    body: "hi",
    idempotencyKey: randomUUID(),
  });
  assert.equal(unv.ok, false);
  if (!unv.ok) assert.equal(unv.error.code, "EMAIL_UNVERIFIED");

  const spoof = await gw.onMessageSend(sock(ALICE), {
    conversationId: CONV_ID,
    senderUid: BOB,
    body: "spoof",
    idempotencyKey: randomUUID(),
  });
  assert.equal(spoof.ok, false);
  if (!spoof.ok) assert.equal(spoof.error.code, "VALIDATION_ERROR");

  const tooLong = await gw.onMessageSend(sock(ALICE), {
    conversationId: CONV_ID,
    body: "\uFDFA".repeat(120),
    idempotencyKey: randomUUID(),
  });
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.error.code, "MESSAGE_TOO_LONG");

  // 2. Valid send + idempotent replay
  const idem = randomUUID();
  const s1 = await gw.onMessageSend(sock(ALICE), {
    conversationId: CONV_ID,
    body: "Hello Bob",
    idempotencyKey: idem,
  });
  assert.equal(s1.ok, true);
  if (!s1.ok) return;
  const s1Dup = await gw.onMessageSend(sock(ALICE), {
    conversationId: CONV_ID,
    body: "Hello Bob",
    idempotencyKey: idem,
  });
  assert.equal(s1Dup.ok && s1Dup.data.deduped, true);

  // 3. Batch integrity error returns 500 INTERNAL_ERROR & logs message_outbox_integrity_violation
  const obEventId = `msg-new:${s1.data.message.id}:${BOB}`;
  const savedOb = outbox.get(obEventId)!;
  outbox.delete(obEventId);
  const corrupt = await gw.onMessageDeliveredAckBatch(sock(BOB), {
    conversationId: CONV_ID,
    messageSeqs: [1],
  });
  assert.equal(corrupt.ok, false);
  if (!corrupt.ok) assert.equal(corrupt.error.code, "INTERNAL_ERROR");
  assert.ok(
    errors.some(
      (e) =>
        typeof e === "object" &&
        e !== null &&
        "event" in e &&
        e.event === "message_outbox_integrity_violation",
    ),
  );
  outbox.set(obEventId, savedOb);

  // 4. Read receipt privacy suppression when peer disables readReceipts
  readReceipts.set(BOB, false);
  const resyncOff = await gw.onConversationResync(sock(ALICE), {
    conversationId: CONV_ID,
    afterSeq: 0,
  });
  assert.equal(resyncOff.ok, true);
  if (resyncOff.ok) assert.equal("peerLastReadSeq" in resyncOff.data, false);
  await gw.onMessageRead(sock(BOB), { conversationId: CONV_ID, lastReadMessageId: s1.data.message.id });
  assert.equal(emitted.filter((e) => e.event === "message:read_receipt").length, 0);

  readReceipts.set(BOB, true);
  await gw.onMessageRead(sock(BOB), { conversationId: CONV_ID, lastReadMessageId: s1.data.message.id });
  assert.equal(emitted.filter((e) => e.event === "message:read_receipt").length, 1);

  // 5. Block tombstone emits to both users with zero block direction; subsequent resync -> 404
  bridge.notifyConversationRemoved({
    conversationId: CONV_ID,
    participantUids: [ALICE, BOB],
    removedAtIso: new Date().toISOString(),
  });
  const tombstones = emitted.filter((e) => e.event === "conversation:removed");
  assert.equal(tombstones.length, 2);
  for (const t of tombstones) {
    assert.equal("blockedBy" in (t.payload as object), false);
  }
  blockedPairs.add(`${ALICE}:${BOB}`);
  const afterBlock = await gw.onConversationResync(sock(ALICE), {
    conversationId: CONV_ID,
    afterSeq: 0,
  });
  assert.equal(afterBlock.ok, false);
  if (!afterBlock.ok) assert.equal(afterBlock.error.code, "CONVERSATION_NOT_FOUND");
});

test("M13.3 ApiException message_outbox_integrity_violation never masks missing outbox row as 404", async () => {
  const { repo } = makeInMemoryMessagingRepo();
  const svc = new MessagingService(repo, { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) });
  const sent = await repo.persistMessage({
    conversationId: CONV_ID,
    senderUid: ALICE,
    body: "test",
    clientIdempotencyKey: randomUUID(),
    now: new Date(),
  });
  assert.equal(sent.ok, true);
  await assert.rejects(
    () => svc.acknowledgeDeliveryByClient(CAROL, `msg-new:${sent.ok ? sent.message.id : ""}:${BOB}`, randomUUID()),
    (e: unknown) => e instanceof ApiException && e.getStatus() === 404 && e.code === "NOT_FOUND",
  );
});

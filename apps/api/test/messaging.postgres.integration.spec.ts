import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { DEFAULT_AVATAR_CONFIG } from "../src/auth/auth.constants";
import { PrismaAuthRepository } from "../src/auth/prisma-auth.repository";
import type { RateLimiter } from "../src/auth/auth.types";
import { ApiException } from "../src/common/api-exception";
import type { PrismaService } from "../src/database/prisma.service";
import { MessagingService } from "../src/messaging/messaging.service";
import {
  computeNextContiguousDeliveredSeq,
  PrismaMessagingRepository,
} from "../src/messaging/prisma-messaging.repository";
import { PrismaSocialRepository } from "../src/social/prisma-social.repository";
import { orderUidPair } from "../src/social/social.constants";

/**
 * Real PostgreSQL 16 CI Integration Suite for Milestone 13.1.
 *
 * Skipped automatically when RUN_DB_TESTS !== "1" (no local PostgreSQL on this Windows host).
 * Executed in GitHub Actions CI after `prisma migrate deploy`:
 *   RUN_DB_TESTS=1 DATABASE_URL="postgresql://..." pnpm --filter @duoverse/api exec node --test dist-test/test/messaging.postgres.integration.spec.js
 */
const shouldRun = process.env.RUN_DB_TESTS === "1" && Boolean(process.env.DATABASE_URL);

const UIDS = ["DV-M31A-2345", "DV-M31B-2345", "DV-M31C-2345", "DV-M31K-2345"] as const;

async function cleanupM131Users(prisma: PrismaClient) {
  await prisma.reportMessageRef.deleteMany({
    where: { conversation: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] } },
  });
  await prisma.socialAuditEvent.deleteMany({ where: { actorUid: { in: [...UIDS] } } });
  await prisma.report.deleteMany({
    where: { OR: [{ reporterUid: { in: [...UIDS] } }, { targetUid: { in: [...UIDS] } }] },
  });
  await prisma.messageDeliveryOutbox.deleteMany({
    where: { conversation: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] } },
  });
  await prisma.conversation.updateMany({
    where: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] },
    data: { lastMessageId: null },
  });
  await prisma.message.deleteMany({
    where: { conversation: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] } },
  });
  await prisma.conversationParticipant.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.conversation.deleteMany({
    where: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] },
  });
  await prisma.voiceAuditEvent.deleteMany({ where: { actorUid: { in: [...UIDS] } } });
  await prisma.voiceRevocationOutbox.deleteMany({ where: { roomRef: { startsWith: "m31-" } } });
  await prisma.duoActiveSlot.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.duoCooldown.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.duoRequest.deleteMany({
    where: { OR: [{ senderUid: { in: [...UIDS] } }, { recipientUid: { in: [...UIDS] } }] },
  });
  await prisma.duoRelationship.deleteMany({
    where: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] },
  });
  await prisma.friendRequest.deleteMany({
    where: { OR: [{ senderUid: { in: [...UIDS] } }, { recipientUid: { in: [...UIDS] } }] },
  });
  await prisma.friendship.deleteMany({
    where: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] },
  });
  await prisma.blockRelationship.deleteMany({
    where: { OR: [{ blockerUid: { in: [...UIDS] } }, { blockedUid: { in: [...UIDS] } }] },
  });
  await prisma.userPrivacySettings.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.emailVerificationToken.deleteMany({ where: { user: { uid: { in: [...UIDS] } } } });
  await prisma.credential.deleteMany({ where: { user: { uid: { in: [...UIDS] } } } });
  await prisma.user.deleteMany({ where: { uid: { in: [...UIDS] } } });
}

async function seedAdultsAndFriends(
  prisma: PrismaClient,
  social: PrismaSocialRepository,
  now: Date,
) {
  const adultDob = new Date("2000-01-01T00:00:00.000Z");
  for (const uid of [UIDS[0], UIDS[1], UIDS[2]]) {
    await prisma.user.create({
      data: {
        uid,
        email: `${uid.toLowerCase()}@test.local`,
        birthDate: adultDob,
        nickname: uid,
      },
    });
  }
  const req = await social.createFriendRequest(UIDS[0], UIDS[1], now);
  assert.equal(req.ok, true);
  if (req.ok) {
    const acc = await social.acceptFriendRequestAtomic(req.record.id, UIDS[1], now);
    assert.equal(acc.ok, true);
  }
}

test(
  "M13.1 PG: minor registration initializes conservative privacy settings and blocks discovery & requests",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const authRepo = new PrismaAuthRepository(prisma as unknown as PrismaService);
    const social = new PrismaSocialRepository(prisma as unknown as PrismaService);
    const now = new Date();
    const minorDob = new Date(Date.UTC(now.getUTCFullYear() - 15, now.getUTCMonth(), now.getUTCDate()));

    try {
      await cleanupM131Users(prisma);
      await prisma.user.create({
        data: {
          uid: UIDS[0],
          email: "m31a@test.local",
          birthDate: new Date("1999-01-01T00:00:00.000Z"),
          nickname: "AdultUser",
        },
      });
      await authRepo.createUserWithCredentialAndToken({
        uid: UIDS[3],
        email: "m31k@test.local",
        birthDate: minorDob,
        avatarJson: DEFAULT_AVATAR_CONFIG,
        passwordHash: "$argon2id$dummy",
        verificationTokenHash: "a".repeat(64),
        verificationExpiresAt: new Date(now.getTime() + 3_600_000),
      });
      await prisma.user.update({ where: { uid: UIDS[3] }, data: { nickname: "MinorFindMe" } });

      const settings = await prisma.userPrivacySettings.findUniqueOrThrow({
        where: { userUid: UIDS[3] },
      });
      assert.equal(settings.findableByNickname, false);
      assert.equal(settings.friendRequestPolicy, "no_one");
      assert.equal(settings.showOnlineStatus, false);
      assert.equal(settings.readReceipts, false);

      // Even if a legacy DB row were flipped to permissive, search & friend requests still block minor.
      await prisma.userPrivacySettings.update({
        where: { userUid: UIDS[3] },
        data: { findableByNickname: true, friendRequestPolicy: "everyone" },
      });
      const found = await social.searchEligibleUsers({
        actorUid: UIDS[0],
        query: "MinorFindMe",
        limit: 10,
        now,
      });
      assert.equal(found.length, 0);

      const req = await social.createFriendRequest(UIDS[0], UIDS[3], now);
      assert.deepEqual(req, { ok: false, reason: "requests_disabled" });
    } finally {
      await cleanupM131Users(prisma);
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.1 PG: canonical conversation open, concurrent monotonic seq, idempotency, read recomputation & contiguous gap",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const social = new PrismaSocialRepository(prisma as unknown as PrismaService);
    const messaging = new PrismaMessagingRepository(prisma as unknown as PrismaService);
    const now = new Date();

    try {
      await cleanupM131Users(prisma);
      await seedAdultsAndFriends(prisma, social, now);

      // Concurrent opens from opposite sides produce exactly ONE canonical conversation.
      const [o1, o2] = await Promise.all([
        messaging.openConversation(UIDS[0], UIDS[1], now),
        messaging.openConversation(UIDS[1], UIDS[0], now),
      ]);
      assert.equal(o1.ok && o2.ok, true);
      if (!o1.ok || !o2.ok) return;
      assert.equal(o1.conversation.id, o2.conversation.id);
      const convId = o1.conversation.id;

      // 8 concurrent sends produce contiguous unique seqs 1..8 and exact unread_count = 8
      const sends = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          messaging.persistMessage({
            conversationId: convId,
            senderUid: UIDS[0],
            body: `হ্যালো ${i + 1}`,
            clientIdempotencyKey: randomUUID(),
            now: new Date(now.getTime() + i),
          }),
        ),
      );
      assert.ok(sends.every((r) => r.ok));
      const seqs = sends
        .map((r) => (r.ok ? Number(r.message.seq) : -1))
        .sort((a, b) => a - b);
      assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8]);

      const recPart = await prisma.conversationParticipant.findUniqueOrThrow({
        where: { conversationId_userUid: { conversationId: convId, userUid: UIDS[1] } },
      });
      assert.equal(recPart.unreadCount, 8);

      // Idempotency key retry returns existing row without incrementing seq or unreadCount; mismatch conflicts
      const idemKey = randomUUID();
      const [rA, rB] = await Promise.all([
        messaging.persistMessage({
          conversationId: convId,
          senderUid: UIDS[0],
          body: "Same text",
          clientIdempotencyKey: idemKey,
          now,
        }),
        messaging.persistMessage({
          conversationId: convId,
          senderUid: UIDS[0],
          body: "Same text",
          clientIdempotencyKey: idemKey,
          now,
        }),
      ]);
      assert.equal([rA, rB].filter((r) => r.ok && !r.idempotentReplay).length, 1);
      assert.equal([rA, rB].filter((r) => r.ok && r.idempotentReplay).length, 1);
      const mismatch = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "Different text",
        clientIdempotencyKey: idemKey,
        now,
      });
      assert.deepEqual(mismatch, { ok: false, reason: "idempotency_conflict" });

      // Mark read at seq 5 -> exact unreadCount = 4 (msgs 6, 7, 8, 9)
      const msg5 = await prisma.message.findUniqueOrThrow({
        where: { conversationId_seq: { conversationId: convId, seq: 5n } },
      });
      const readRes = await messaging.markConversationRead(convId, UIDS[1], msg5.id, now);
      assert.deepEqual(readRes, { ok: true, lastReadSeq: 5n, unreadCount: 4 });

      // Out-of-order delivered_at: seq 1 and seq 3 delivered, seq 2 still NULL -> contiguous MUST stay 1!
      await prisma.message.updateMany({
        where: { conversationId: convId, seq: { in: [1n, 3n] } },
        data: { deliveredAt: now },
      });
      const gap1 = await prisma.$transaction((tx) =>
        computeNextContiguousDeliveredSeq(tx, convId, UIDS[1], 0n),
      );
      assert.equal(gap1, 1n);

      await prisma.message.update({
        where: { conversationId_seq: { conversationId: convId, seq: 2n } },
        data: { deliveredAt: now },
      });
      const gapFilled = await prisma.$transaction((tx) =>
        computeNextContiguousDeliveredSeq(tx, convId, UIDS[1], 1n),
      );
      assert.equal(gapFilled, 3n);

      // Decision 2: Unfriend keeps history readable (readOnly: true) and blocks new sends
      await social.removeFriendshipAndDuo(UIDS[0], UIDS[1], UIDS[0], now, new Date(now.getTime() + 86_400_000));
      const unfriendedView = await messaging.getConversationForActor(convId, UIDS[1]);
      assert.equal(unfriendedView?.readOnly, true);
      const sendAfterUnfriend = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "Should fail",
        clientIdempotencyKey: randomUUID(),
        now,
      });
      assert.deepEqual(sendAfterUnfriend, { ok: false, reason: "not_friends" });

      // Re-friend, then block: hides thread uniformly from BOTH parties & suppresses unresolved outbox rows
      const rf = await social.createFriendRequest(UIDS[0], UIDS[1], now);
      assert.equal(rf.ok, true);
      if (rf.ok) await social.acceptFriendRequestAtomic(rf.record.id, UIDS[1], now);

      await Promise.all([
        social.createBlockAndCleanup(UIDS[0], UIDS[1], now, new Date(now.getTime() + 86_400_000)),
        messaging.persistMessage({
          conversationId: convId,
          senderUid: UIDS[1],
          body: "Race vs block",
          clientIdempotencyKey: randomUUID(),
          now,
        }),
      ]);
      assert.equal(await messaging.getConversationForActor(convId, UIDS[0]), null);
      assert.equal(await messaging.getConversationForActor(convId, UIDS[1]), null);

      // M13.3: createBlockAndCleanup() already suppresses all unresolved outbox rows transactionally,
      // so a subsequent suppressPendingOutboxForPair() call is an idempotent no-op (suppressedCount === 0).
      const suppressedByBlockCount = await prisma.messageDeliveryOutbox.count({
        where: {
          conversationId: convId,
          status: "failed",
          lastError: "SUPPRESSED_BY_BLOCK",
          leaseToken: null,
          deliveryAttemptId: null,
          lockedUntil: null,
        },
      });
      assert.ok(suppressedByBlockCount >= 9);

      const suppressed = await messaging.suppressPendingOutboxForPair(UIDS[0], UIDS[1], now);
      assert.equal(suppressed.suppressedCount, 0);
      const remainingUnsuppressed = await prisma.messageDeliveryOutbox.count({
        where: {
          conversationId: convId,
          status: { in: ["pending", "processing"] },
        },
      });
      assert.equal(remainingUnsuppressed, 0);
    } finally {
      await cleanupM131Users(prisma);
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.1 PG: CHECK constraints, ON DELETE RESTRICT, duo voice_epoch, and voice_revocation_outbox uniqueness",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const social = new PrismaSocialRepository(prisma as unknown as PrismaService);
    const messaging = new PrismaMessagingRepository(prisma as unknown as PrismaService);
    const now = new Date();

    try {
      await cleanupM131Users(prisma);
      await seedAdultsAndFriends(prisma, social, now);

      const opened = await messaging.openConversation(UIDS[0], UIDS[1], now);
      assert.equal(opened.ok, true);
      if (!opened.ok) return;
      const convId = opened.conversation.id;

      const sent = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "ক্ষ্ম 👨\u200d👩\u200d👧\u200d👦",
        clientIdempotencyKey: randomUUID(),
        now,
      });
      assert.equal(sent.ok, true);
      if (!sent.ok) return;

      // 1. Reversed pair violates conversations_ordered_pair_check
      const [low, high] = orderUidPair(UIDS[0], UIDS[1]);
      await assert.rejects(() =>
        prisma.$executeRaw`
          INSERT INTO "conversations" ("user_low_uid", "user_high_uid", "updated_at")
          VALUES (${high}, ${low}, NOW())
        `,
      );

      // 2. Decision 4 messages_body_bounds_check rejects empty body & > 8000 UTF-8 bytes
      await assert.rejects(() =>
        prisma.$executeRaw`
          INSERT INTO "messages" ("conversation_id", "seq", "sender_uid", "body", "client_idempotency_key")
          VALUES (${convId}::uuid, 99, ${UIDS[0]}, '', ${randomUUID()}::uuid)
        `,
      );
      const tooManyBytes = "😀".repeat(2001); // 2001 chars / 8004 bytes
      await assert.rejects(() =>
        prisma.$executeRaw`
          INSERT INTO "messages" ("conversation_id", "seq", "sender_uid", "body", "client_idempotency_key")
          VALUES (${convId}::uuid, 100, ${UIDS[0]}, ${tooManyBytes}, ${randomUUID()}::uuid)
        `,
      );

      // 3. conversations.last_message_id ON DELETE RESTRICT rejects deleting referenced message (P2003)
      await assert.rejects(
        () => prisma.message.delete({ where: { id: sent.message.id } }),
        (err: unknown) =>
          typeof err === "object" && err !== null && "code" in err && err.code === "P2003",
      );

      // 4. duo_relationships.voice_epoch defaults to 1 and CHECK >= 1 rejects 0
      const duo = await prisma.duoRelationship.create({
        data: { userLowUid: low, userHighUid: high, active: false },
      });
      assert.equal(duo.voiceEpoch, 1);
      await assert.rejects(() =>
        prisma.duoRelationship.update({ where: { id: duo.id }, data: { voiceEpoch: 0 } }),
      );

      // 5. voice_revocation_outbox UNIQUE(parent_event_id, room_type, room_ref) + NULLS DISTINCT + RESTRICT
      const parent = await prisma.voiceRevocationOutbox.create({
        data: {
          eventId: `m31-parent-${randomUUID()}`,
          eventType: "account_suspended",
          roomType: "all_active",
          roomRef: `m31-${UIDS[0]}`,
          oldEpoch: 0,
          targetEpoch: 0,
          targetUids: [UIDS[0]],
          expansionComplete: false,
        },
      });
      await prisma.voiceRevocationOutbox.create({
        data: {
          parentEventId: parent.id,
          eventId: `m31-child-1-${randomUUID()}`,
          eventType: "account_suspended",
          roomType: "room",
          roomRef: "m31-R1",
          oldEpoch: 1,
          targetEpoch: 2,
          targetUids: [UIDS[0]],
        },
      });
      await assert.rejects(
        () =>
          prisma.voiceRevocationOutbox.create({
            data: {
              parentEventId: parent.id,
              eventId: `m31-child-dup-${randomUUID()}`,
              eventType: "account_suspended",
              roomType: "room",
              roomRef: "m31-R1",
              oldEpoch: 2,
              targetEpoch: 3,
              targetUids: [UIDS[0]],
            },
          }),
        (err: unknown) =>
          typeof err === "object" && err !== null && "code" in err && err.code === "P2002",
      );

      // Multiple standalone rows with parentEventId = NULL for the same room MUST be allowed
      await prisma.voiceRevocationOutbox.create({
        data: {
          parentEventId: null,
          eventId: `m31-solo-1-${randomUUID()}`,
          eventType: "room_closed",
          roomType: "room",
          roomRef: "m31-R2",
          oldEpoch: 1,
          targetEpoch: 2,
          targetUids: [UIDS[0]],
        },
      });
      await prisma.voiceRevocationOutbox.create({
        data: {
          parentEventId: null,
          eventId: `m31-solo-2-${randomUUID()}`,
          eventType: "room_closed",
          roomType: "room",
          roomRef: "m31-R2",
          oldEpoch: 2,
          targetEpoch: 3,
          targetUids: [UIDS[0]],
        },
      });

      // Deleting parent while child exists MUST fail with P2003 (ON DELETE RESTRICT)
      await assert.rejects(
        () => prisma.voiceRevocationOutbox.delete({ where: { id: parent.id } }),
        (err: unknown) =>
          typeof err === "object" && err !== null && "code" in err && err.code === "P2003",
      );
    } finally {
      await cleanupM131Users(prisma);
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.1 PG alignment: suspended sender/peer checks, block-before-suspension oracle guard, interleaved turns, concurrent send-vs-read, outbox rollback & seq cursor pagination",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const social = new PrismaSocialRepository(prisma as unknown as PrismaService);
    const messaging = new PrismaMessagingRepository(prisma as unknown as PrismaService);
    const now = new Date();

    try {
      await cleanupM131Users(prisma);
      await seedAdultsAndFriends(prisma, social, now);

      const opened = await messaging.openConversation(UIDS[0], UIDS[1], now);
      assert.equal(opened.ok, true);
      if (!opened.ok) return;
      const convId = opened.conversation.id;

      // 1. Interleaved turns (A->B, B->A, A->B): recipient own messages do NOT inflate unread or stall contiguous gap!
      const m1 = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "Turn 1 from A",
        clientIdempotencyKey: randomUUID(),
        now,
      });
      const m2 = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[1],
        body: "Reply from B",
        clientIdempotencyKey: randomUUID(),
        now: new Date(now.getTime() + 10),
      });
      const m3 = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "Turn 3 from A",
        clientIdempotencyKey: randomUUID(),
        now: new Date(now.getTime() + 20),
      });
      assert.ok(m1.ok && m2.ok && m3.ok);
      if (!m1.ok || !m2.ok || !m3.ok) return;

      const partB = await prisma.conversationParticipant.findUniqueOrThrow({
        where: { conversationId_userUid: { conversationId: convId, userUid: UIDS[1] } },
      });
      assert.equal(partB.unreadCount, 2); // Only A's messages (seq 1 & 3), NOT B's own seq 2!

      await prisma.message.updateMany({
        where: { id: { in: [m1.message.id, m3.message.id] } },
        data: { deliveredAt: now },
      });
      const contiguousB = await prisma.$transaction((tx) =>
        computeNextContiguousDeliveredSeq(tx, convId, UIDS[1], 0n),
      );
      assert.equal(contiguousB, 3n); // B's undelivered own message seq 2 must NOT create a false gap!

      // 2. Concurrent persistMessage() vs markConversationRead() keeps exact unreadCount
      await Promise.all([
        messaging.persistMessage({
          conversationId: convId,
          senderUid: UIDS[0],
          body: "Conc 1",
          clientIdempotencyKey: randomUUID(),
          now: new Date(now.getTime() + 30),
        }),
        messaging.persistMessage({
          conversationId: convId,
          senderUid: UIDS[0],
          body: "Conc 2",
          clientIdempotencyKey: randomUUID(),
          now: new Date(now.getTime() + 31),
        }),
        messaging.markConversationRead(convId, UIDS[1], m1.message.id, new Date(now.getTime() + 32)),
        messaging.markConversationRead(convId, UIDS[1], m3.message.id, new Date(now.getTime() + 33)),
      ]);
      const afterConcPartB = await prisma.conversationParticipant.findUniqueOrThrow({
        where: { conversationId_userUid: { conversationId: convId, userUid: UIDS[1] } },
      });
      const expectedUnread = await prisma.message.count({
        where: {
          conversationId: convId,
          senderUid: { not: UIDS[1] },
          seq: { gt: afterConcPartB.lastReadSeq },
        },
      });
      assert.equal(afterConcPartB.unreadCount, expectedUnread);

      // 3. Atomic rollback when message_delivery_outbox insert fails (zero orphan message or bumped lastSeq)
      const beforeConv = await prisma.conversation.findUniqueOrThrow({ where: { id: convId } });
      const beforeCount = await prisma.message.count({ where: { conversationId: convId } });
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION dv_test_fail_msg_outbox() RETURNS trigger AS $$
        BEGIN
          IF NEW.conversation_id = '${convId}'::uuid THEN
            RAISE EXCEPTION 'simulated outbox failure' USING ERRCODE = '23514';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER dv_trg_fail_msg_outbox
        BEFORE INSERT ON message_delivery_outbox
        FOR EACH ROW EXECUTE FUNCTION dv_test_fail_msg_outbox();
      `);
      try {
        await assert.rejects(() =>
          messaging.persistMessage({
            conversationId: convId,
            senderUid: UIDS[0],
            body: "Must roll back completely",
            clientIdempotencyKey: randomUUID(),
            now: new Date(now.getTime() + 40),
          }),
        );
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS dv_trg_fail_msg_outbox ON message_delivery_outbox;`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS dv_test_fail_msg_outbox();`);
      }
      const afterConv = await prisma.conversation.findUniqueOrThrow({ where: { id: convId } });
      const afterCount = await prisma.message.count({ where: { conversationId: convId } });
      assert.equal(afterCount, beforeCount);
      assert.equal(afterConv.lastSeq, beforeConv.lastSeq);
      assert.equal(afterConv.lastMessageId, beforeConv.lastMessageId);

      // 4. listMessagesBySeqCursor(): descending seq order, multi-page pagination, non-participant = null
      const page1 = await messaging.listMessagesBySeqCursor(convId, UIDS[0], 2);
      assert.ok(page1);
      assert.deepEqual(
        page1.items.map((m) => Number(m.seq)),
        [5, 4],
      );
      assert.equal(page1.nextBeforeSeq, 4n);
      const page2 = await messaging.listMessagesBySeqCursor(convId, UIDS[0], 2, page1.nextBeforeSeq ?? undefined);
      assert.ok(page2);
      assert.deepEqual(
        page2.items.map((m) => Number(m.seq)),
        [3, 2],
      );
      assert.equal(page2.nextBeforeSeq, 2n);
      const page3 = await messaging.listMessagesBySeqCursor(convId, UIDS[0], 2, page2.nextBeforeSeq ?? undefined);
      assert.ok(page3);
      assert.deepEqual(
        page3.items.map((m) => Number(m.seq)),
        [1],
      );
      assert.equal(page3.nextBeforeSeq, null);
      assert.equal(await messaging.listMessagesBySeqCursor(convId, UIDS[2], 10), null);

      // 5. Suspended peer returns uniform `not_found`; suspended sender returns `sender_suspended`;
      //    blocked sender gets `blocked` BEFORE peer suspension check (no suspension oracle!).
      await prisma.user.update({ where: { uid: UIDS[1] }, data: { suspendedAt: now, suspendedUntil: null } });
      const sendToSuspended = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "To suspended peer",
        clientIdempotencyKey: randomUUID(),
        now,
      });
      assert.deepEqual(sendToSuspended, { ok: false, reason: "not_found" });

      const sendFromSuspended = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[1],
        body: "From suspended sender",
        clientIdempotencyKey: randomUUID(),
        now,
      });
      assert.deepEqual(sendFromSuspended, { ok: false, reason: "sender_suspended" });

      await social.createBlockAndCleanup(UIDS[0], UIDS[1], now, new Date(now.getTime() + 86_400_000));
      const sendWhileBlockedAndSuspended = await messaging.persistMessage({
        conversationId: convId,
        senderUid: UIDS[0],
        body: "Blocked and peer suspended",
        clientIdempotencyKey: randomUUID(),
        now,
      });
      assert.deepEqual(sendWhileBlockedAndSuspended, { ok: false, reason: "blocked" });
      assert.equal(await messaging.listMessagesBySeqCursor(convId, UIDS[0], 10), null);
    } finally {
      await cleanupM131Users(prisma);
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.2 PG: full REST MessagingService flows, inbox block/hidden filtering before LIMIT, afterSeq catch-up, preferences, chat restrictions, minor readReceipts & report_message_refs",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const social = new PrismaSocialRepository(prisma as unknown as PrismaService);
    const repo = new PrismaMessagingRepository(prisma as unknown as PrismaService);
    const allowAll: RateLimiter = { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
    const service = new MessagingService(repo, allowAll);
    const now = new Date();

    try {
      await cleanupM131Users(prisma);
      await seedAdultsAndFriends(prisma, social, now);
      // Make A and C friends as well; seed minor K as friend of A (testing minor privacy in messaging DTO).
      const reqAC = await social.createFriendRequest(UIDS[0], UIDS[2], now);
      assert.equal(reqAC.ok, true);
      if (reqAC.ok) await social.acceptFriendRequestAtomic(reqAC.record.id, UIDS[2], now);

      const minorDob = new Date(Date.UTC(now.getUTCFullYear() - 15, now.getUTCMonth(), now.getUTCDate()));
      await prisma.user.create({
        data: { uid: UIDS[3], email: "m31k@test.local", birthDate: minorDob, nickname: "MinorFriend" },
      });
      await prisma.userPrivacySettings.create({
        data: {
          userUid: UIDS[3],
          findableByNickname: false,
          friendRequestPolicy: "no_one",
          showOnlineStatus: false,
          readReceipts: false,
        },
      });
      const [lowAK, highAK] = orderUidPair(UIDS[0], UIDS[3]);
      await prisma.friendship.create({ data: { userLowUid: lowAK, userHighUid: highAK } });

      // 1. Open conversations (idempotent)
      const convAB = await service.openConversation(UIDS[0], UIDS[1]);
      const convABAgain = await service.openConversation(UIDS[1], UIDS[0]);
      assert.equal(convAB.id, convABAgain.id);
      const convAC = await service.openConversation(UIDS[0], UIDS[2]);
      const convAK = await service.openConversation(UIDS[0], UIDS[3]);

      // Minor privacy defaults: K has readReceipts: false -> A does NOT see peerLastReadSeq; zero birthDate/age
      assert.equal("peerLastReadSeq" in convAK, false);
      assert.equal("birthDate" in convAK.peer, false);
      assert.equal("isMinor" in convAK.peer, false);

      // 2. Send messages, idempotency replay & conflict, history pagination + afterSeq catch-up
      const idem = randomUUID();
      const s1 = await service.sendMessage(UIDS[0], convAB.id, {
        kind: "text",
        body: "হ্যালো বব",
        idempotencyKey: idem,
      });
      assert.equal(s1.idempotentReplay, false);
      assert.equal(s1.message.seq, 1);

      const s1Replay = await service.sendMessage(UIDS[0], convAB.id, {
        kind: "text",
        body: "হ্যালো বব",
        idempotencyKey: idem,
      });
      assert.equal(s1Replay.idempotentReplay, true);
      assert.equal(s1Replay.message.id, s1.message.id);

      await assert.rejects(
        () =>
          service.sendMessage(UIDS[0], convAB.id, {
            kind: "text",
            body: "tampered",
            idempotencyKey: idem,
          }),
        (e: unknown) => e instanceof ApiException && e.getStatus() === 409 && e.code === "VERSION_CONFLICT",
      );

      const s2 = await service.sendMessage(UIDS[2], convAC.id, {
        kind: "text",
        body: "From C",
        idempotencyKey: randomUUID(),
      });
      const s3 = await service.sendMessage(UIDS[3], convAK.id, {
        kind: "text",
        body: "From K",
        idempotencyKey: randomUUID(),
      });
      assert.equal(s2.message.seq, 1);
      assert.equal(s3.message.seq, 1);

      const catchUp = await service.listMessages(UIDS[1], convAB.id, { afterSeq: 0, limit: 10 });
      assert.equal(catchUp.items.length, 1);
      assert.equal(catchUp.items[0]?.id, s1.message.id);

      // 3. Preferences: hide AC for A -> excluded from inbox and totalUnread; mute AK
      const unreadBeforeHide = await service.getUnreadCount(UIDS[0]);
      assert.equal(unreadBeforeHide.totalUnread, 2); // C + K
      const prefHidden = await service.updatePreferences(UIDS[0], convAC.id, { hidden: true });
      assert.equal(prefHidden.hidden, true);
      assert.equal((await service.getUnreadCount(UIDS[0])).totalUnread, 1); // K only!

      // Block AK -> hidden BEFORE LIMIT from both A and K, uniform 404 everywhere
      await social.createBlockAndCleanup(UIDS[0], UIDS[3], now, new Date(now.getTime() + 86_400_000));
      const inboxA = await service.listConversations(UIDS[0], 1);
      assert.equal(inboxA.items.length, 1);
      assert.equal(inboxA.items[0]?.id, convAB.id);
      assert.equal(inboxA.totalUnread, 0);
      await assert.rejects(
        () => service.getConversation(UIDS[3], convAK.id),
        (e: unknown) => e instanceof ApiException && e.getStatus() === 404 && e.code === "CONVERSATION_NOT_FOUND",
      );

      // Unhiding AC brings it back; reading clears unread and keeps lastReadAt monotonic
      await service.updatePreferences(UIDS[0], convAC.id, { hidden: false, muted: true });
      const readRes = await service.markRead(UIDS[0], convAC.id, s2.message.id);
      assert.equal(readRes.unreadCount, 0);
      assert.equal(readRes.totalUnread, 0);

      // 4. Chat-restricted sender & suspended sender rejected inside service/repository tx
      await prisma.user.update({
        where: { uid: UIDS[0] },
        data: { restrictedScope: "chat", restrictedUntil: null },
      });
      await assert.rejects(
        () =>
          service.sendMessage(UIDS[0], convAB.id, {
            kind: "text",
            body: "blocked by chat restriction",
            idempotencyKey: randomUUID(),
          }),
        (e: unknown) => e instanceof ApiException && e.getStatus() === 403 && e.code === "CHAT_RESTRICTED",
      );
      await prisma.user.update({
        where: { uid: UIDS[0] },
        data: { restrictedScope: null, restrictedUntil: null, suspendedAt: now, suspendedUntil: null },
      });
      await assert.rejects(
        () =>
          service.sendMessage(UIDS[0], convAB.id, {
            kind: "text",
            body: "blocked by suspension",
            idempotencyKey: randomUUID(),
          }),
        (e: unknown) => e instanceof ApiException && e.getStatus() === 403 && e.code === "ACCOUNT_SUSPENDED",
      );
      await prisma.user.update({
        where: { uid: UIDS[0] },
        data: { suspendedAt: null, suspendedUntil: null },
      });

      // 5. Report message snapshot verification (participant-owned succeeds; foreign message aborts with message_not_found)
      const badReport = await social.submitReportAtomic({
        reporterUid: UIDS[0],
        targetUid: UIDS[1],
        reason: "harassment",
        note: "Wrong message ref",
        alsoBlock: false,
        messageIds: [s2.message.id], // Belongs to A-C, NOT A-B!
        dedupeSince: new Date(now.getTime() - 600_000),
        now,
        cooldownUntil: new Date(now.getTime() + 86_400_000),
        requestId: "req-bad-ref",
      });
      assert.deepEqual(badReport, { ok: false, reason: "message_not_found" });

      const goodReport = await social.submitReportAtomic({
        reporterUid: UIDS[0],
        targetUid: UIDS[1],
        reason: "harassment",
        note: "Valid message ref",
        alsoBlock: false,
        messageIds: [s1.message.id],
        dedupeSince: new Date(now.getTime() - 600_000),
        now,
        cooldownUntil: new Date(now.getTime() + 86_400_000),
        requestId: "req-good-ref",
      });
      assert.equal(goodReport.ok, true);
      if (goodReport.ok) {
        const refs = await prisma.reportMessageRef.findMany({ where: { reportId: goodReport.report.id } });
        assert.equal(refs.length, 1);
        assert.equal(refs[0]?.bodySnapshot, "হ্যালো বব");
      }

      // 6. Unfriend preserves readOnly history and rejects send
      await social.removeFriendshipAndDuo(UIDS[0], UIDS[1], UIDS[0], now, new Date(now.getTime() + 86_400_000));
      const detailAfterUnfriend = await service.getConversation(UIDS[1], convAB.id);
      assert.equal(detailAfterUnfriend.readOnly, true);
      await assert.rejects(
        () =>
          service.sendMessage(UIDS[1], convAB.id, {
            kind: "text",
            body: "No longer friends",
            idempotencyKey: randomUUID(),
          }),
        (e: unknown) => e instanceof ApiException && e.getStatus() === 403 && e.code === "NOT_FRIENDS",
      );
    } finally {
      await cleanupM131Users(prisma);
      await prisma.$disconnect();
    }
  },
);

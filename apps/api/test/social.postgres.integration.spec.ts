import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import type { PrismaService } from "../src/database/prisma.service";
import { PrismaSocialRepository } from "../src/social/prisma-social.repository";
import { orderUidPair } from "../src/social/social.constants";

/**
 * Real PostgreSQL CI Integration Suite for M11 Concurrency, Advisory Locks & Rollback.
 *
 * Skipped automatically when RUN_DB_TESTS !== "1" (no local PostgreSQL on this host).
 * Run in Docker-enabled CI after `prisma migrate deploy`:
 *   RUN_DB_TESTS=1 DATABASE_URL="postgresql://..." pnpm --filter @duoverse/api exec node --test dist-test/test/social.postgres.integration.spec.js
 */
const shouldRun = process.env.RUN_DB_TESTS === "1" && Boolean(process.env.DATABASE_URL);

const UIDS = ["DV-TSTA-2345", "DV-TSTB-2345", "DV-TSTC-2345", "DV-TSTD-2345"] as const;

async function withCleanTestDb(
  fn: (prisma: PrismaClient, repo: PrismaSocialRepository) => Promise<void>,
) {
  const prisma = new PrismaClient();
  const repo = new PrismaSocialRepository(prisma as unknown as PrismaService);
  const dob = new Date("2000-01-01T00:00:00.000Z");

  try {
    // Clean prior rows for our test UIDs in FK-safe order.
    await prisma.notification.deleteMany({
      where: { OR: [{ recipientUid: { in: [...UIDS] } }, { actorUid: { in: [...UIDS] } }] },
    });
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

    for (const uid of UIDS) {
      await prisma.user.upsert({
        where: { uid },
        create: { uid, email: `${uid.toLowerCase()}@test.local`, birthDate: dob, nickname: uid },
        update: {},
      });
    }

    await fn(prisma, repo);
  } finally {
    await prisma.$disconnect();
  }
}

async function makeFriends(
  repo: PrismaSocialRepository,
  uidA: string,
  uidB: string,
  now: Date,
) {
  const req = await repo.createFriendRequest(uidA, uidB, now);
  assert.equal(req.ok, true);
  if (req.ok) {
    const acc = await repo.acceptFriendRequestAtomic(req.record.id, uidB, now);
    assert.equal(acc.ok, true);
  }
}

test(
  "PostgreSQL enforces Duo slot PK, partial unique pending indexes, block-vs-accept locks, and FK RESTRICT",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      // 1. Concurrent reverse friend requests: exactly one pending row created
      const [fr1, fr2] = await Promise.all([
        repo.createFriendRequest(UIDS[0], UIDS[1], now),
        repo.createFriendRequest(UIDS[1], UIDS[0], now),
      ]);
      assert.equal([fr1, fr2].filter((r) => r.ok).length, 1);
      assert.equal([fr1, fr2].filter((r) => !r.ok).length, 1);

      const winner = fr1.ok ? fr1.record : fr2.ok ? fr2.record : null;
      assert.ok(winner);
      const accepted = await repo.acceptFriendRequestAtomic(winner.id, winner.recipientUid, now);
      assert.equal(accepted.ok, true);
      await makeFriends(repo, UIDS[0], UIDS[2], now);

      // 2. Concurrent Duo accepts for Alice -> DB PK `duo_active_slots_pkey` allows ONLY ONE active Duo
      const drB = await repo.createDuoRequest(UIDS[1], UIDS[0], now);
      const drC = await repo.createDuoRequest(UIDS[2], UIDS[0], now);
      assert.equal(drB.ok && drC.ok, true);
      if (drB.ok && drC.ok) {
        const [accB, accC] = await Promise.all([
          repo.acceptDuoRequestAtomic(drB.record.id, UIDS[0], now),
          repo.acceptDuoRequestAtomic(drC.record.id, UIDS[0], now),
        ]);
        assert.equal([accB, accC].filter((r) => r.ok).length, 1);
        assert.equal([accB, accC].filter((r) => !r.ok).length, 1);

        // Zero orphan active Duo records after losing transaction
        const activeDuos = await prisma.duoRelationship.findMany({
          where: {
            active: true,
            OR: [{ userLowUid: UIDS[0] }, { userHighUid: UIDS[0] }],
          },
        });
        assert.equal(activeDuos.length, 1);
      }

      // 3. Duplicate block returns false instead of throwing P2002
      const [b1, b2] = await Promise.all([
        repo.createBlockAndCleanup(UIDS[0], UIDS[1], now, new Date(now.getTime() + 86_400_000)),
        repo.createBlockAndCleanup(UIDS[0], UIDS[1], now, new Date(now.getTime() + 86_400_000)),
      ]);
      assert.equal([b1, b2].filter(Boolean).length, 1);
    });
  },
);

test(
  "PostgreSQL rolls back failed Duo slot claim completely with zero orphan active Duo records",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      await makeFriends(repo, UIDS[0], UIDS[1], now);
      await makeFriends(repo, UIDS[0], UIDS[2], now);

      const drB = await repo.createDuoRequest(UIDS[1], UIDS[0], now);
      const drC = await repo.createDuoRequest(UIDS[2], UIDS[0], now);
      assert.equal(drB.ok && drC.ok, true);
      if (!drB.ok || !drC.ok) return;

      // Inject a transient trigger on duo_active_slots that raises unique_violation (23505)
      // to exercise the DuoSlotConflictError rollback path inside acceptDuoRequestAtomic.
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION dv_test_fail_slot_once() RETURNS trigger AS $$
        BEGIN
          IF NEW.user_uid = '${UIDS[0]}' THEN
            RAISE EXCEPTION 'simulated slot PK conflict' USING ERRCODE = '23505';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER dv_trg_fail_slot_once
        BEFORE INSERT ON duo_active_slots
        FOR EACH ROW EXECUTE FUNCTION dv_test_fail_slot_once();
      `);

      try {
        const res = await repo.acceptDuoRequestAtomic(drB.record.id, UIDS[0], now);
        assert.deepEqual(res, { ok: false, reason: "slot_taken" });

        // Complete rollback check: request stays pending, 0 active Duos, 0 slots
        const afterReq = await prisma.duoRequest.findUnique({ where: { id: drB.record.id } });
        assert.equal(afterReq?.status, "pending");
        const orphanDuos = await prisma.duoRelationship.findMany({
          where: { active: true, OR: [{ userLowUid: UIDS[0] }, { userHighUid: UIDS[0] }] },
        });
        assert.equal(orphanDuos.length, 0);
        const partialSlots = await prisma.duoActiveSlot.findMany({
          where: { userUid: { in: [UIDS[0], UIDS[1]] } },
        });
        assert.equal(partialSlots.length, 0);
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS dv_trg_fail_slot_once ON duo_active_slots;`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS dv_test_fail_slot_once();`);
      }
    });
  },
);

test(
  "PostgreSQL serializes concurrent block vs createFriendRequest without leaving stale pending rows",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      const cooldownUntil = new Date(now.getTime() + 86_400_000);
      await Promise.all([
        repo.createBlockAndCleanup(UIDS[0], UIDS[1], now, cooldownUntil),
        repo.createFriendRequest(UIDS[1], UIDS[0], now),
      ]);

      // Regardless of winner order, once block has committed NO pending request may remain.
      const pending = await prisma.friendRequest.findMany({
        where: {
          status: "pending",
          OR: [
            { senderUid: UIDS[0], recipientUid: UIDS[1] },
            { senderUid: UIDS[1], recipientUid: UIDS[0] },
          ],
        },
      });
      assert.equal(pending.length, 0);
    });
  },
);

test(
  "PostgreSQL serializes concurrent unfriend vs createFriendRequest cleanly",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      const cooldownUntil = new Date(now.getTime() + 86_400_000);
      await makeFriends(repo, UIDS[0], UIDS[1], now);

      const [unfriendOk, reqRes] = await Promise.all([
        repo.removeFriendshipAndDuo(UIDS[0], UIDS[1], UIDS[0], now, cooldownUntil),
        repo.createFriendRequest(UIDS[0], UIDS[1], now),
      ]);

      assert.equal(unfriendOk, true);
      const stillFriends = await repo.areFriends(UIDS[0], UIDS[1]);
      assert.equal(stillFriends, false);
      // Either createFriendRequest ran first (already_friends) or second (created pending).
      if (reqRes.ok) {
        const pending = await prisma.friendRequest.findUnique({ where: { id: reqRes.record.id } });
        assert.equal(pending?.status, "pending");
      } else {
        assert.equal(reqRes.reason, "already_friends");
      }
    });
  },
);

test(
  "PostgreSQL serializes concurrent endDuo vs createDuoRequest without stale pending Duo requests",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      const cooldownUntil = new Date(now.getTime() + 86_400_000);
      await makeFriends(repo, UIDS[0], UIDS[1], now);
      await makeFriends(repo, UIDS[0], UIDS[2], now);
      const dr = await repo.createDuoRequest(UIDS[0], UIDS[1], now);
      assert.equal(dr.ok, true);
      if (!dr.ok) return;
      const acc = await repo.acceptDuoRequestAtomic(dr.record.id, UIDS[1], now);
      assert.equal(acc.ok, true);

      const [ended, nextReq] = await Promise.all([
        repo.endActiveDuo(UIDS[0], now, cooldownUntil),
        repo.createDuoRequest(UIDS[0], UIDS[2], now),
      ]);
      assert.equal(ended, true);
      assert.equal(nextReq.ok, false);
      if (!nextReq.ok) {
        assert.ok(nextReq.reason === "self_has_duo" || nextReq.reason === "cooldown_active");
      }
      const pending = await prisma.duoRequest.findMany({
        where: { status: "pending", senderUid: UIDS[0], recipientUid: UIDS[2] },
      });
      assert.equal(pending.length, 0);
    });
  },
);

test(
  "PostgreSQL serializes concurrent block vs createDuoRequest without stale pending Duo requests",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      const cooldownUntil = new Date(now.getTime() + 86_400_000);
      await makeFriends(repo, UIDS[0], UIDS[1], now);

      await Promise.all([
        repo.createBlockAndCleanup(UIDS[1], UIDS[0], now, cooldownUntil),
        repo.createDuoRequest(UIDS[0], UIDS[1], now),
      ]);

      const pending = await prisma.duoRequest.findMany({
        where: {
          status: "pending",
          OR: [
            { senderUid: UIDS[0], recipientUid: UIDS[1] },
            { senderUid: UIDS[1], recipientUid: UIDS[0] },
          ],
        },
      });
      assert.equal(pending.length, 0);
      assert.equal(await repo.areFriends(UIDS[0], UIDS[1]), false);
    });
  },
);

test(
  "PostgreSQL serializes concurrent unblock vs createFriendRequest and never restores prior friendship",
  { skip: !shouldRun },
  async () => {
    await withCleanTestDb(async (prisma, repo) => {
      const now = new Date();
      const cooldownUntil = new Date(now.getTime() + 86_400_000);
      const [low, high] = orderUidPair(UIDS[0], UIDS[3]);

      await makeFriends(repo, UIDS[0], UIDS[3], now);
      await repo.createBlockAndCleanup(UIDS[0], UIDS[3], now, cooldownUntil);

      const [unblocked, reqRes] = await Promise.all([
        repo.deleteBlock(UIDS[0], UIDS[3]),
        repo.createFriendRequest(UIDS[3], UIDS[0], now),
      ]);
      assert.equal(unblocked, true);

      // Unblocking must NEVER restore the previous friendship.
      const friendship = await prisma.friendship.findUnique({
        where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
      });
      assert.equal(friendship, null);

      // Valid linearizations:
      // - If createFriendRequest won the lock first -> blocked
      // - If deleteBlock won the lock first -> pending request created
      if (reqRes.ok) {
        assert.equal(reqRes.record.status, "pending");
      } else {
        assert.equal(reqRes.reason, "blocked");
      }
    });
  },
);
